// Connects a round's page to the site: saving, versions, and sending. See docs/round-format.md.

const [, type, slug] = location.pathname.split("/");
const api = `/api/round/${type}/${slug}`;
const STORE = `feedback/${type}`;

const SHEET = new CSSStyleSheet();
SHEET.replaceSync(`
	:host { all: initial; }
	* { box-sizing: border-box; font: inherit; color: inherit; margin: 0; }
	.ui { font: 16px/1.45 "Mona Sans", system-ui, sans-serif; color: #f6f1ea; }
	[hidden] { display: none !important; }
	button, .button { min-height: 44px; padding: 8px 16px; border: 1px solid #85766b; border-radius: 10px;
		background: #241c19; cursor: pointer; text-decoration: none; }
	button:disabled { opacity: .55; cursor: default; }
	button[aria-pressed="true"] { border-color: #ff9c36; background: #ff9c36; color: #1d0b00; }
	button.main { border-color: #ff9c36; background: #ff9c36; color: #1d0b00; font-weight: 700; }
	a { color: #ff9c36; }
	:focus-visible { outline: 3px solid #ff9c36; outline-offset: 2px; }
	small { font-size: 14px; color: #d2c7bd; }
	.stack { display: grid; gap: 12px; }
	.row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }

	.versions { padding: 12px; border: 1px solid #85766b; border-radius: 16px; background: #1c1614; }
	.strip { display: flex; gap: 8px; overflow-x: auto; padding: 4px; }
	.strip button { flex: none; display: grid; gap: 6px; width: 116px; padding: 6px; font-size: 14px; }
	.strip img, .strip i { display: block; width: 100%; height: 76px; border-radius: 6px; background: #241c19;
		object-fit: cover; }
	.old { display: grid; gap: 12px; }
	.old img, .old video { display: block; max-width: 100%; max-height: 70vh; border-radius: 10px; }
	.old h3 { font-size: 20px; font-weight: 700; }
	dl { display: grid; gap: 4px; }
	dt { font-size: 14px; color: #d2c7bd; }
	dd + dt { margin-top: 6px; }

	.moved { max-width: 1240px; margin: 12px auto; padding: 12px 16px; border: 1px solid #85766b;
		border-radius: 16px; background: #1c1614; }
	summary { cursor: pointer; min-height: 32px; }
	ul { margin: 8px 0 0; padding-left: 20px; }

	.bar { position: fixed; z-index: 2147483000; inset: auto 0 0; display: flex; gap: 12px; align-items: center;
		justify-content: space-between; padding: 10px 16px calc(10px + env(safe-area-inset-bottom));
		border-top: 1px solid #85766b; background: #15100f; }
	.bar p { flex: 1; text-align: center; }

	dialog { width: min(480px, calc(100vw - 24px)); max-height: calc(100dvh - 24px); margin: auto; padding: 20px;
		overflow: auto; border: 1px solid #85766b; border-radius: 16px; background: #1c1614; }
	dialog::backdrop { background: rgb(0 0 0 / .7); }
	h2 { font-size: 24px; font-weight: 800; }
	label { display: grid; gap: 6px; }
	label.check { grid-template-columns: 24px 1fr; align-items: start; }
	input:not([type="checkbox"]), textarea { width: 100%; min-height: 44px; padding: 10px 12px;
		border: 1px solid #85766b; border-radius: 10px; background: #15100f; }
	input[type="checkbox"] { width: 22px; height: 22px; accent-color: #ff9c36; }
	[role="alert"]:not(:empty) { color: #ff7a6b; }
`);

/** Makes an element. Text always goes in as text, so nothing anyone wrote can become markup. */
function make(tag, props = {}, ...children) {
	const { data, ...rest } = props;
	const element = Object.assign(document.createElement(tag), rest);
	for (const [name, value] of Object.entries(data ?? {})) element.setAttribute(name, value);
	element.append(...children.filter((child) => child !== null && child !== undefined));
	return element;
}

/** A box the page's own styles can't reach. */
function sealed(...children) {
	const host = document.createElement("div");
	const root = host.attachShadow({ mode: "open" });
	root.adoptedStyleSheets = [SHEET];
	root.append(make("div", { className: "ui" }, ...children));
	return host;
}

const WEEK = 7 * 24 * 60 * 60 * 1000;
const drafts = { answers: {}, notes: {}, savedAt: 0 };

/** What someone typed about themselves. It lasts until they close the tab. */
let typed = null;

function readDrafts() {
	try {
		for (const key of Object.keys(localStorage).filter((key) => key.startsWith("feedback/"))) {
			const { savedAt } = JSON.parse(localStorage.getItem(key));
			if (savedAt < Date.now() - WEEK) localStorage.removeItem(key);
		}
		Object.assign(drafts, JSON.parse(localStorage.getItem(STORE)));
		typed = JSON.parse(sessionStorage.getItem("feedback/me"));
	} catch {
		// Private windows can refuse storage. Answers then live until the page closes.
	}
}

function writeDrafts() {
	drafts.savedAt = Date.now();
	try {
		localStorage.setItem(STORE, JSON.stringify(drafts));
	} catch {
		// See readDrafts.
	}
}

const EMPTY = { value: null, picks: [], note: "" };
const isEmpty = (answer) => answer.value === null && !answer.picks.length && !answer.note.trim();

function start(round) {
	const versions = round.designs.flatMap((design) => design.versions);
	const answerTo = (ref) => drafts.answers[ref] ?? round.mine.answers[ref] ?? EMPTY;
	const noteNow = () => drafts.notes[slug] ?? round.mine.note;
	const painters = [];

	const hasChanges = () =>
		drafts.notes[slug] !== undefined || versions.some(({ ref }) => drafts.answers[ref]);
	const isAnswered = (design) => design.versions.some(({ ref }) => !isEmpty(answerTo(ref)));

	const count = make("p", { data: { "aria-live": "polite" } });
	const send = make("button", {
		type: "button",
		className: "main",
		onclick: () => openDialog(),
	});

	function paint() {
		for (const painter of painters) painter();
		const answered = round.designs.filter(isAnswered);
		if (round.designs.length === 0) count.textContent = "Everything here has a newer version";
		else if (!round.isOpen) count.textContent = "This round is closed";
		else count.textContent = `${answered.length} of ${round.designs.length} answered`;
		send.hidden = !round.isOpen || round.designs.length === 0;
		send.textContent = round.mine.sent && !hasChanges() ? "Sent" : "Send";
		send.disabled = !hasChanges();
		document.dispatchEvent(
			new CustomEvent("feedback:change", {
				detail: { answered: answered.map((design) => design.id) },
			}),
		);
	}

	function change(ref, part) {
		drafts.answers[ref] = { ...answerTo(ref), ...part };
		writeDrafts();
		paint();
	}

	/** Makes the answer buttons, favorites and note inside `scope` belong to one version. */
	function connect(scope, version) {
		const values = [...scope.querySelectorAll("[data-v]")];
		const picks = [...scope.querySelectorAll("[data-pick]")];
		const note = scope.querySelector("[data-note]");
		for (const button of values) {
			button.addEventListener("click", () => {
				const { value } = answerTo(version.ref);
				change(version.ref, {
					value: value === button.dataset.v ? null : button.dataset.v,
				});
			});
		}
		for (const button of picks) {
			button.addEventListener("click", () => {
				const chosen = new Set(answerTo(version.ref).picks);
				if (!chosen.delete(button.dataset.pick)) chosen.add(button.dataset.pick);
				change(version.ref, { picks: [...chosen] });
			});
		}
		note?.addEventListener("input", () => change(version.ref, { note: note.value }));
		for (const control of [...values, ...picks, note]) {
			if (control) control.disabled = !round.isOpen;
		}
		painters.push(() => {
			const answer = answerTo(version.ref);
			for (const button of values) {
				button.setAttribute("aria-pressed", String(button.dataset.v === answer.value));
			}
			for (const button of picks) {
				button.setAttribute("aria-pressed", String(answer.picks.includes(button.dataset.pick)));
			}
			if (note && note.value !== answer.note) note.value = answer.note;
		});
	}

	const reasons = ({ changed, why }) =>
		changed &&
		make(
			"dl",
			{},
			make("dt", { textContent: "What changed" }),
			make("dd", { textContent: changed }),
			make("dt", { textContent: "Why" }),
			make("dd", { textContent: why }),
		);

	const show = (item) =>
		item.film
			? make("video", {
					src: item.src,
					poster: item.poster ?? "",
					controls: true,
					playsInline: true,
					preload: "none",
					ariaLabel: item.alt,
				})
			: make("img", { src: item.src, alt: item.alt, loading: "lazy" });

	/** An older version, drawn by the site because the page only has the newest one. */
	function olderVersion(version) {
		const box = make(
			"div",
			{ className: "old" },
			make("h3", { textContent: version.label }),
			make("small", { textContent: `Made ${version.made}` }),
			reasons(version) || null,
			...version.media.map(show),
			make(
				"div",
				{
					className: "row",
					role: "group",
					ariaLabel: `Your answer to ${version.label}`,
				},
				...version.options.map((option) =>
					make("button", {
						type: "button",
						textContent: option.label,
						data: { "data-v": option.value },
					}),
				),
			),
			version.picks.length > 0
				? make(
						"div",
						{ className: "row", role: "group", ariaLabel: "Your favorites" },
						make("small", { textContent: "Tap your favorites" }),
						...version.picks.map((pick) =>
							make("button", {
								type: "button",
								textContent: pick,
								data: { "data-pick": pick },
							}),
						),
					)
				: null,
			make(
				"label",
				{},
				"Anything to add?",
				make("textarea", {
					rows: 2,
					maxLength: 1000,
					data: { "data-note": "" },
				}),
			),
		);
		connect(box, version);
		return box;
	}

	/** The row of small pictures that opens the other versions of one design. */
	function versionRow(card, design) {
		const [newest] = design.versions;
		const body = make("div");
		const tabs = design.versions.map((version) =>
			make(
				"button",
				{ type: "button", onclick: () => open(version) },
				version.image ? make("img", { src: version.image, alt: "", loading: "lazy" }) : make("i"),
				make("span", { textContent: version.name }),
			),
		);
		const host = sealed(
			make(
				"div",
				{ className: "versions stack" },
				make("strong", {
					textContent: `${design.versions.length} versions. Vote on each one`,
				}),
				make("div", { className: "strip", role: "group", ariaLabel: "Versions" }, ...tabs),
				body,
			),
		);
		const pageParts = [...card.children].map((child) => [child, child.style.display]);
		const drawn = new Map();
		function open(version) {
			design.versions.forEach((each, index) => {
				tabs[index].setAttribute("aria-pressed", String(each === version));
			});
			for (const [child, display] of pageParts) {
				if (version === newest) child.style.display = display;
				else child.style.setProperty("display", "none", "important");
			}
			if (!drawn.has(version)) {
				drawn.set(version, version === newest ? reasons(version) || "" : olderVersion(version));
			}
			body.replaceChildren(drawn.get(version));
			paint();
		}
		host.style.cssText = "display:block;grid-column:1/-1;width:100%;margin:0 0 16px";
		card.prepend(host);
		open(newest);
	}

	function movedList() {
		if (round.moved.length === 0) return;
		const host = sealed(
			make(
				"details",
				{ className: "moved", open: round.designs.length === 0 },
				make("summary", {
					textContent:
						round.moved.length === 1
							? "One design here has a newer version"
							: `${round.moved.length} designs here have a newer version`,
				}),
				make(
					"ul",
					{},
					...round.moved.map(({ label, url }) =>
						make("li", {}, make("a", { href: url, textContent: label })),
					),
				),
			),
		);
		host.style.cssText = "display:block;padding:0 16px";
		document.body.prepend(host);
	}

	const dialog = make("dialog");

	const field = (label, props) => {
		const input = make("input", props);
		return [make("label", {}, label, input), input];
	};

	// Turnstile can't draw inside a sealed box, so its element is a child of the bar shown there.
	const check = make("div", { slot: "check" });

	function openDialog() {
		const { me } = round;
		const known = me ?? typed ?? { name: "", email: "", updates: false };
		const [nameLabel, name] = field("Your name or nickname", {
			value: known.name,
			required: true,
			maxLength: 80,
			autocomplete: "name",
		});
		const [emailLabel, email] = field(me ? "Your email address (optional)" : "Your email address", {
			type: "email",
			value: known.email,
			required: !me,
			autocomplete: "email",
		});
		emailLabel.hidden = Boolean(me?.email);
		if (!me) {
			const check = round.emails ? " We'll email you to check it's you." : "";
			emailLabel.append(
				make("small", { textContent: `So we know which feedback is yours.${check}` }),
			);
		}
		const mayTakePart = make("input", { type: "checkbox", required: Boolean(round.forWhom) });
		const partLabel = make(
			"label",
			{ className: "check" },
			mayTakePart,
			"I'm 18 or older and live outside the UK and Europe",
		);
		partLabel.hidden = !round.forWhom;
		const updates = make("input", {
			type: "checkbox",
			checked: Boolean(me?.updates),
		});
		const updatesLabel = make(
			"label",
			{ className: "check" },
			updates,
			"Email me when there's a new round. I can stop these at any time.",
		);
		updatesLabel.hidden = !round.emails;
		const problem = make("p", { role: "alert" });
		const submit = make("button", {
			className: "main",
			textContent: "Send my feedback",
		});
		const form = make(
			"form",
			{ className: "stack" },
			make("h2", { textContent: "Send your feedback" }),
			nameLabel,
			emailLabel,
			partLabel,
			updatesLabel,
			make(
				"small",
				{},
				"Rick and our AI helper review your feedback. Please leave personal details out of your answers and notes. ",
				make("a", {
					href: "/privacy",
					target: "_blank",
					textContent: "What we do with it",
				}),
			),
			round.turnstile ? make("slot", { name: "check" }) : null,
			problem,
			make(
				"div",
				{ className: "row" },
				submit,
				make("button", {
					type: "button",
					textContent: "Not yet",
					onclick: () => dialog.close(),
				}),
			),
		);
		form.addEventListener("submit", async (event) => {
			event.preventDefault();
			submit.disabled = true;
			problem.textContent = "";
			const who = {
				name: name.value.trim(),
				email: email.value.trim(),
				updates: updates.checked,
				mayTakePart: mayTakePart.checked,
			};
			const result = await submitAll(who);
			submit.disabled = false;
			if (result.error) {
				problem.textContent = result.error;
				window.turnstile?.reset(check);
				return;
			}
			thank(who.name, who.email, result.emailed);
		});
		dialog.replaceChildren(form);
		dialog.showModal();
		if (round.turnstile) drawCheck();
	}

	function thank(name, email, emailed) {
		dialog.replaceChildren(
			make(
				"div",
				{ className: "stack" },
				make("h2", { textContent: `Thanks, ${name}.` }),
				make("p", {
					textContent: emailed
						? `Check ${email} and press the button in our email, so we know it's you.`
						: "We have your feedback. You can change your answers and send them again.",
				}),
				make(
					"div",
					{ className: "row" },
					make("a", {
						className: "button",
						href: `/${type}/`,
						textContent: "See all rounds",
					}),
					make("button", {
						type: "button",
						textContent: "Close",
						onclick: () => dialog.close(),
					}),
				),
			),
		);
	}

	let checkLoad;
	function drawCheck() {
		checkLoad ??= new Promise((resolve, reject) => {
			const src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
			document.head.append(make("script", { src, onload: resolve, onerror: reject }));
		});
		checkLoad.then(() => {
			if (check.childElementCount === 0) {
				window.turnstile.render(check, {
					sitekey: round.turnstile,
					theme: "dark",
				});
			}
		}, console.error);
	}

	async function submitAll(who) {
		const answers = Object.fromEntries(
			versions.map(({ ref }) => [ref, answerTo(ref)]).filter(([, answer]) => !isEmpty(answer)),
		);
		const response = await fetch(api, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				...who,
				note: noteNow(),
				answers,
				turnstile: round.turnstile ? window.turnstile?.getResponse(check) : undefined,
			}),
		}).catch(() => null);
		const result = await response?.json().catch(() => null);
		if (!result)
			return {
				error: "That didn't go through. Check your connection and try again.",
			};
		if (result.error) return result;
		round.mine = { answers, note: noteNow(), sent: true };
		for (const { ref } of versions) delete drafts.answers[ref];
		delete drafts.notes[slug];
		writeDrafts();
		typed = { name: who.name, email: who.email };
		try {
			sessionStorage.setItem("feedback/me", JSON.stringify(typed));
		} catch {
			// See readDrafts.
		}
		paint();
		return result;
	}

	for (const { id } of round.moved) {
		const card = document.querySelector(`[data-q="${id}"]`);
		card.setAttribute("data-moved", "");
		card.style.setProperty("display", "none", "important");
	}
	for (const design of round.designs) {
		const card = document.querySelector(`[data-q="${design.id}"]`);
		connect(card, design.versions[0]);
		if (design.versions.length > 1) versionRow(card, design);
	}
	const pageNote = [...document.querySelectorAll("[data-note]")].find(
		(field) => !field.closest("[data-q]"),
	);
	if (pageNote) {
		pageNote.value = noteNow();
		pageNote.disabled = !round.isOpen;
		pageNote.addEventListener("input", () => {
			drafts.notes[slug] = pageNote.value;
			writeDrafts();
			paint();
		});
	}
	movedList();
	const bar = sealed(
		make(
			"div",
			{ className: "bar" },
			make("a", {
				className: "button",
				href: `/${type}/`,
				textContent: "All rounds",
			}),
			count,
			send,
		),
		dialog,
	);
	bar.append(check);
	document.body.append(bar);

	document.dispatchEvent(new CustomEvent("feedback:ready"));
	paint();
	goToQuestion();
}

function goToQuestion() {
	const id = new URLSearchParams(location.hash.slice(1)).get("q");
	const card = id && document.querySelector(`[data-q="${CSS.escape(id)}"]`);
	if (!card) return;
	// Pictures grow the page while they load, so keep the card in place until someone moves.
	const growth = new ResizeObserver(() => card.scrollIntoView());
	growth.observe(document.body);
	const stop = () => growth.disconnect();
	for (const move of ["wheel", "pointerdown", "keydown"])
		addEventListener(move, stop, { once: true });
	setTimeout(stop, 5000);
}

function explain(words) {
	const bar = sealed(make("div", { className: "bar" }, make("p", { textContent: words })));
	document.body.append(bar);
}

document.fonts.add(
	new FontFace("Mona Sans", 'url("/fonts/mona-sans-latin-wght.woff2")', { weight: "200 900" }),
);
readDrafts();
addEventListener("hashchange", goToQuestion);
const response = await fetch(api).catch(() => null);
const round = await response?.json().catch(() => null);
if (round && !round.error) start(round);
else explain(round?.error ?? "We couldn't load your answers. Reload the page to try again.");
