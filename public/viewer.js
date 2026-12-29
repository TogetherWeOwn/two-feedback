// Shows an item's files, the same on the site and on the dashboard: pictures to zoom into, films,
// sounds, and small pages and 3D models that open on the whole screen.

/** Makes an element. Text always goes in as text, so nothing anyone wrote can become markup. */
export function make(tag, props = {}, ...children) {
	const { data, ...rest } = props;
	const element = Object.assign(document.createElement(tag), rest);
	for (const [name, value] of Object.entries(data ?? {})) {
		if (value !== null) element.setAttribute(name, value);
	}
	element.append(...children.flat().filter((child) => child || child === 0));
	return element;
}

/** Lets people open a link in a new tab, and handles a plain click here. */
export const onPlainClick = (act) => (event) => {
	if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
	event.preventDefault();
	act();
};

export const quiet = (textContent, onclick, props = {}) =>
	make("button", { type: "button", className: "quiet", textContent, onclick, ...props });

const PASS_KEYS = new Set(["Tab", "Escape", "Shift", "Control", "Meta", "Alt", "AltGraph"]);
const viewerRun = Math.random().toString(36).slice(2);
let viewerStep = 0;
let openViewer = null;

// A viewer's history entry stays behind without its dialog, and nothing opens it again.
const isLeftOver = () => !openViewer && Boolean(history.state?.viewer);
let skipping = null;

/** Goes back to the item, past every entry the viewer left. */
function returnToItem() {
	skipping = { direction: "back" };
	history.back();
}

function rememberNextPage() {
	if (history.state?.viewer && !history.state.viewerHasNext) {
		history.replaceState({ ...history.state, viewerHasNext: true }, "", location.href);
	}
}

// A history jump can skip the viewer. A full tab won't reveal a later cross-site page.
globalThis.addEventListener?.("pageswap", (event) => {
	if (event.activation === null) rememberNextPage();
});
if (globalThis.history && isLeftOver()) {
	if (performance.getEntriesByType?.("navigation")[0]?.type === "back_forward") rememberNextPage();
	returnToItem();
}
globalThis.addEventListener?.("pageshow", (event) => {
	if (!event.persisted) return;
	skipping = null;
	rememberNextPage();
	if (isLeftOver()) returnToItem();
});

globalThis.addEventListener?.("popstate", (event) => {
	if (openViewer) {
		if (history.state?.viewer !== openViewer.step) {
			// Forward can arrive before the browser delivers the close event.
			const { dialog } = openViewer;
			openViewer = null;
			dialog.close();
		}
		return;
	}
	if (!isLeftOver()) {
		// The cross-site jump could have gone backward. If Forward never left this
		// document, the next Back must pass the duplicate item as well.
		if (skipping?.direction === "forward" && skipping.from === location.href) {
			event.stopImmediatePropagation();
			returnToItem();
		} else skipping = null;
		return;
	}
	event.stopImmediatePropagation();
	// Forward from the item continues to a later page, if there is one.
	const isForward =
		!skipping &&
		(history.state.viewerHasNext ||
			globalThis.navigation?.canGoForward ||
			history.length > history.state.length);
	if (isForward) {
		skipping = { direction: "forward", from: location.href };
		history.forward();
	} else returnToItem();
});

/** A window over everything else. Escape and the browser's back button close it too. */
function openWindow(label, tools, stage) {
	const dialog = make(
		"dialog",
		{ className: "viewer", ariaLabel: label, tabIndex: -1 },
		make(
			"header",
			{ className: "viewer-top" },
			tools,
			quiet("Close", () => dialog.close()),
		),
		stage,
	);
	const step = `${viewerRun}:${++viewerStep}`;
	skipping = null;
	const base = history.state && typeof history.state === "object" ? history.state : null;
	history.pushState({ ...base, viewer: step }, "", location.href);
	// The entry is the last one now. A longer history later means that a page follows it.
	history.replaceState({ ...history.state, length: history.length }, "", location.href);
	openViewer = { step, dialog };
	const keys = new AbortController();
	const keepKeys = (event) => {
		if (
			!dialog.open ||
			event.ctrlKey ||
			event.metaKey ||
			event.altKey ||
			PASS_KEYS.has(event.key) ||
			(event.target !== globalThis && dialog.contains(event.target))
		) {
			return;
		}
		event.stopImmediatePropagation();
		dialog.focus({ preventScroll: true });
	};
	// The page underneath has keys of its own.
	dialog.addEventListener("keydown", (event) => event.stopPropagation());
	globalThis.addEventListener?.("keydown", keepKeys, { capture: true, signal: keys.signal });
	dialog.addEventListener("close", () => {
		keys.abort();
		dialog.remove();
		if (openViewer?.step !== step) return;
		openViewer = null;
		if (history.state?.viewer === step) returnToItem();
	});
	document.body.append(dialog);
	dialog.showModal();
	return dialog;
}

const between = (low, value, high) => Math.min(Math.max(value, low), high);

/** Opens pictures on the whole screen, to zoom into and to go through one by one. */
export function openPictures(pictures, start = 0) {
	let at = start;
	/** The picture's top left corner on the stage, and how large one of its pixels is there. */
	const place = { x: 0, y: 0, scale: 1 };
	let isFitted = true;
	let image = make("img");
	const stage = make("div", { className: "viewer-stage" }, image);
	const caption = make("p", { data: { "aria-live": "polite" } });
	const size = make("output");
	const step = (by, label, disabled) =>
		quiet(label, () => go(by), { hidden: pictures.length < 2, disabled });
	const back = step(-1, "Back", start === 0);
	const next = step(1, "Next", start === pictures.length - 1);

	const wide = () => stage.clientWidth / image.naturalWidth;
	/** The whole picture on the stage. A tiny one doesn't grow until it's a blur. */
	const fitScale = () => Math.min(wide(), stage.clientHeight / image.naturalHeight, 2);
	/** Far enough to see every pixel, also in a picture of a long page. */
	const limit = () => Math.max(fitScale() * 8, wide() * 3);
	const middle = () => ({ x: stage.clientWidth / 2, y: stage.clientHeight / 2 });

	/** Keeps an edge from coming loose, and centers what is smaller than the stage. */
	const hold = (offset, length, room) =>
		length <= room ? (room - length) / 2 : between(room - length, offset, 0);

	function put({ x, y, scale }) {
		if (!image.naturalWidth) return;
		const fit = fitScale();
		place.scale = between(fit, scale, limit());
		isFitted = place.scale <= fit * 1.001;
		place.x = hold(x, image.naturalWidth * place.scale, stage.clientWidth);
		place.y = hold(y, image.naturalHeight * place.scale, stage.clientHeight);
		image.style.transform = `translate(${place.x}px, ${place.y}px) scale(${place.scale})`;
		stage.classList.toggle("zoomed", !isFitted);
		size.textContent = `${(place.scale / fit).toFixed(1)}×`;
	}

	const fit = () => put({ x: 0, y: 0, scale: 0 });

	/** Zooms while the point under the finger or the mouse stays where it is. */
	function zoom(factor, { x, y } = middle()) {
		const scale = between(fitScale(), place.scale * factor, limit());
		const grown = scale / place.scale;
		put({ x: x - (x - place.x) * grown, y: y - (y - place.y) * grown, scale });
	}

	const toggle = (point) => (isFitted ? zoom(Math.max(2.5, wide() / fitScale()), point) : fit());

	/** Puts a loaded picture on the stage, without moving what someone is looking at. */
	function mount(loaded) {
		const scale = (place.scale * image.naturalWidth) / loaded.naturalWidth;
		image.replaceWith(loaded);
		image = loaded;
		if (isFitted) fit();
		else put({ ...place, scale });
	}

	async function load(src, alt) {
		const loaded = make("img", { src, alt, draggable: false });
		return loaded.decode().then(
			() => loaded,
			() => null,
		);
	}

	/** Shows the picture we already have, and then the largest file once it is here. */
	async function show() {
		const asked = at;
		const { src, full, alt } = pictures[at];
		const count = pictures.length > 1 ? `${at + 1} of ${pictures.length}. ` : "";
		caption.textContent = count + alt;
		const losingFocus =
			(at === 0 && document.activeElement === back) ||
			(at === pictures.length - 1 && document.activeElement === next);
		back.disabled = at === 0;
		next.disabled = at === pictures.length - 1;
		if (losingFocus) dialog.focus({ preventScroll: true });
		isFitted = true;
		stage.classList.add("waiting");
		stage.dataset.note = "Loading";
		for (const file of [src, full].filter(Boolean)) {
			const loaded = await load(file, alt);
			if (at !== asked || !stage.isConnected) return;
			if (loaded) {
				mount(loaded);
				stage.classList.remove("waiting");
			}
			stage.dataset.note = file === src && full ? "Loading the full size" : "";
		}
		if (stage.classList.contains("waiting")) {
			image = make("img");
			stage.replaceChildren(image);
			isFitted = true;
			stage.classList.remove("zoomed");
			size.textContent = "";
			stage.dataset.note = "This picture didn't load";
		}
	}

	function go(by) {
		if (!pictures[at + by]) return;
		at += by;
		void show();
	}

	// ---- Fingers and the mouse ---------------------------------------------------------------

	const fingers = new Map();
	let gesture = null;
	let lastTap = 0;

	const spot = ({ clientX, clientY }) => {
		const { left, top } = stage.getBoundingClientRect();
		return { x: clientX - left, y: clientY - top };
	};
	/** Where the fingers are together, and how far apart. */
	function grip() {
		const [a, b = a] = fingers.values();
		return {
			x: (a.x + b.x) / 2,
			y: (a.y + b.y) / 2,
			spread: Math.hypot(a.x - b.x, a.y - b.y),
		};
	}

	stage.addEventListener("pointerdown", (event) => {
		if (event.button !== 0) return;
		stage.setPointerCapture(event.pointerId);
		fingers.set(event.pointerId, spot(event));
		if (fingers.size === 1)
			gesture = { start: spot(event), at: event.timeStamp, wasFitted: isFitted };
		else gesture.isPinch = true;
	});
	stage.addEventListener("pointermove", (event) => {
		if (!fingers.has(event.pointerId)) return;
		const before = grip();
		fingers.set(event.pointerId, spot(event));
		const now = grip();
		put({ ...place, x: place.x + now.x - before.x, y: place.y + now.y - before.y });
		if (before.spread > 0 && now.spread > 0) zoom(now.spread / before.spread, now);
	});
	const lift = (event) => {
		if (!fingers.delete(event.pointerId) || fingers.size > 0) return;
		const { start, at: since, wasFitted, isPinch } = gesture;
		if (isPinch || event.type === "pointercancel") return;
		const end = spot(event);
		const [across, down] = [end.x - start.x, end.y - start.y];
		if (Math.hypot(across, down) < 10) {
			if (event.timeStamp - since > 500) return;
			// One click zooms with a mouse. A finger taps twice, as everywhere else.
			const isSecond = event.timeStamp - lastTap < 350;
			lastTap = isSecond ? 0 : event.timeStamp;
			if (event.pointerType === "mouse" ? !isSecond : isSecond) toggle(end);
		} else if (wasFitted && event.pointerType !== "mouse" && Math.abs(across) > 60) {
			if (Math.abs(across) > Math.abs(down) * 1.5) go(across < 0 ? 1 : -1);
		}
	};
	stage.addEventListener("pointerup", lift);
	stage.addEventListener("pointercancel", lift);
	stage.addEventListener(
		"wheel",
		(event) => {
			event.preventDefault();
			const lines = event.deltaMode === 1 ? 16 : 1;
			zoom(Math.exp(-event.deltaY * lines * (event.ctrlKey ? 0.01 : 0.002)), spot(event));
		},
		{ passive: false },
	);

	const light = quiet(
		"Light",
		() => light.setAttribute("aria-pressed", String(stage.classList.toggle("light"))),
		{ title: "Light background" },
	);
	const dialog = openWindow(
		"Full picture",
		[
			caption,
			make(
				"div",
				{ className: "row" },
				back,
				next,
				quiet("−", () => zoom(1 / 1.5), { ariaLabel: "Zoom out" }),
				size,
				quiet("+", () => zoom(1.5), { ariaLabel: "Zoom in" }),
				quiet("Fit", fit),
				light,
			),
		],
		stage,
	);
	const PAN = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
	dialog.addEventListener("keydown", (event) => {
		if (event.ctrlKey || event.metaKey || event.altKey) return;
		const { key } = event;
		if (key === "+" || key === "=") zoom(1.5);
		else if (key === "-") zoom(1 / 1.5);
		else if (key === "0") fit();
		else if (PAN[key]) {
			event.preventDefault();
			const [x, y] = PAN[key];
			if (isFitted) go(-x);
			else put({ ...place, x: place.x + x * 80, y: place.y + y * 80 });
		}
	});
	const sizes = new ResizeObserver(() => (isFitted ? fit() : put(place)));
	sizes.observe(stage);
	dialog.addEventListener("close", () => sizes.disconnect());
	void show();
}

/** Opens a small page on the whole screen, to play with or to scroll through. */
function openPage({ src, alt }) {
	const frame = () => {
		const made = make("iframe", { src, title: alt, allow: "fullscreen; autoplay" });
		made.setAttribute("sandbox", "allow-scripts allow-downloads allow-pointer-lock");
		// Keys go to the page right away, so a game works without a click first.
		made.onload = () => made.focus();
		return made;
	};
	const stage = make("div", { className: "viewer-stage" }, frame());
	openWindow(
		alt,
		[
			make("p", { textContent: alt }),
			make(
				"div",
				{ className: "row" },
				quiet("Start over", () => stage.replaceChildren(frame())),
				document.fullscreenEnabled &&
					quiet("Full screen", () => {
						// A dialog can't fill the screen itself, but what is in it can.
						stage.requestFullscreen().catch(console.error);
						stage.firstElementChild.focus();
					}),
			),
		],
		stage,
	);
}

let viewerCode = null;
let codeTries = 0;

/** The 3D viewer is large, so it only loads here. A browser remembers an address that failed. */
function loadViewer() {
	viewerCode ??= import(codeTries++ ? `./model.js?${codeTries}` : "./model.js").catch((error) => {
		viewerCode = null;
		throw error;
	});
	return viewerCode;
}

/** Opens a 3D model on the whole screen, with its poster until it is ready. */
function openModel(model) {
	const stage = make("div", { className: "model" });
	const dialog = openWindow(model.alt, [make("p", { textContent: model.alt })], stage);

	const wait = (...children) =>
		stage.replaceChildren(
			make(
				"div",
				{ className: "viewer-stage model-wait" },
				still(model.poster),
				make("div", { className: "model-note" }, children),
			),
		);

	async function start() {
		const attempt = new AbortController();
		const { signal } = attempt;
		dialog.addEventListener("close", () => attempt.abort(), { signal });

		function fail(error) {
			if (signal.aborted) return;
			attempt.abort();
			if (error) console.error(error);
			const again = quiet("Try again", start);
			const why = error?.advice ?? "The 3D model didn't load. Check your connection.";
			wait(make("p", { role: "alert", textContent: why }), again);
			again.focus();
		}

		const bar = make("progress", { ariaLabel: "How much is here" });
		wait(make("p", { role: "status", textContent: "Loading the 3D model" }), bar);
		try {
			const { inspect } = await loadViewer();
			await inspect(stage, model, {
				signal,
				onProgress: (part) => {
					bar.value = part;
				},
				onLost: () => fail({ advice: "This device stopped the 3D model to save memory." }),
			});
		} catch (error) {
			fail(error);
		}
	}
	void start();
}

const still = (src, alt = "") => make("img", { src, alt, loading: "lazy", decoding: "async" });

function showFilm({ src, alt, poster }) {
	const film = make("video", {
		src,
		poster: poster ?? "",
		controls: true,
		loop: true,
		playsInline: true,
		preload: "metadata",
		ariaLabel: alt,
	});
	const problem = make("p", { role: "alert" });
	film.addEventListener("error", () => {
		problem.textContent = "This film didn't load. Reload the page to try again.";
	});
	return make("figure", {}, film, make("figcaption", { textContent: alt }), problem);
}

const showSound = ({ src, alt, poster }) =>
	make(
		"figure",
		{},
		poster && still(poster),
		make("figcaption", { textContent: alt }),
		make("audio", { src, controls: true, preload: "none" }),
	);

/** A picture of something that opens on the whole screen. */
const showOpener = (open, words) => (file) =>
	make(
		"figure",
		{},
		make(
			"button",
			{ type: "button", className: "opens", onclick: () => open(file) },
			still(file.poster),
			make("span", { className: "flag", textContent: words }),
		),
		make("figcaption", { textContent: file.alt }),
	);

/** The elements for a list of files, in order. */
export function showMedia(media) {
	const pictures = media.filter(({ kind }) => kind === "picture");
	const showPicture = (picture) =>
		make(
			"a",
			{
				className: "opens",
				href: picture.full ?? picture.src,
				target: "_blank",
				onclick: onPlainClick(() => openPictures(pictures, pictures.indexOf(picture))),
			},
			still(picture.src, picture.alt),
			make("span", { className: "flag", textContent: "Zoom" }),
		);
	const SHOW = {
		film: showFilm,
		sound: showSound,
		page: showOpener(openPage, "Open and try it"),
		model: showOpener(openModel, "Look around in 3D"),
		picture: showPicture,
	};
	return media.map((file) => SHOW[file.kind](file));
}
