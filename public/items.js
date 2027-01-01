// Every item of one type on one page: a grid with filters, and a closer look at one item.

import { EMPTY, pairsIn, pickPair, readDrafts } from "./pairs.js";
import { productPicker } from "./products.js";
import { make, onPlainClick, openPictures, showMedia } from "./viewer.js";

const root = document.querySelector("#items");
const { type, title: typeTitle } = root.dataset;
const api = { items: `/api/items/${type}`, feedback: `/api/feedback/${type}` };
const STORE = `feedback/${type}`;
const VIEW = `view/${type}`;
const WEEK = 7 * 24 * 60 * 60 * 1000;
const cutoff = Date.now() - WEEK;

/** Storage can be refused in private windows. Answers then live until the page closes. */
function stored(storage, key) {
	try {
		return JSON.parse(storage.getItem(key));
	} catch {
		return null;
	}
}

function store(storage, key, value) {
	try {
		storage.setItem(key, JSON.stringify(value));
	} catch {
		// See stored.
	}
}

function storedAnswers(key) {
	const draft = stored(localStorage, key);
	if (!draft) return;
	if (draft.savedAt > cutoff) return draft.answers;
	try {
		localStorage.removeItem(key);
	} catch {
		// See stored.
	}
}

function clearOldAnswers() {
	try {
		for (const key of Object.keys(localStorage).filter((name) => name.startsWith("feedback/"))) {
			storedAnswers(key);
		}
	} catch {
		// See stored.
	}
}

const isEmpty = ({ value, picks, note }) => value === null && !picks.length && !note.trim();
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function start(page) {
	const { items, mine } = page;
	for (const [id, picks] of Object.entries(page.interests ?? {}))
		mine[`${id}/@interest`] = { ...EMPTY, picks };
	const current = (item) => item.versions.filter((v) => v.isCurrent ?? v === item.versions[0]);
	const byId = new Map(items.map((item) => [item.id, item]));
	const itemOf = (ref) => byId.get(ref.slice(0, ref.indexOf("/")));

	// ---- Answers -----------------------------------------------------------------------------

	const unsent = readDrafts(storedAnswers(STORE), items, page.hasPairs);
	// A product can be withdrawn before a pick of it was sent. The site would refuse it.
	for (const [ref, answer] of Object.entries(unsent)) {
		if (!ref.endsWith("/@interest")) continue;
		const isOffered = (key) => page.catalog.some((p) => p.key === key && p.available);
		answer.picks = answer.picks.filter((key) => isOffered(key) || mine[ref]?.picks.includes(key));
	}
	const answerTo = (ref) => unsent[ref] ?? mine[ref] ?? EMPTY;
	const isAnswered = (item) => current(item).every((v) => !isEmpty(answerTo(v.ref)));
	const isNewSinceAnswer = (item) =>
		current(item).some(
			(v) =>
				isEmpty(answerTo(v.ref)) &&
				item.versions.some(
					(old) => old.productKind === v.productKind && old !== v && !isEmpty(answerTo(old.ref)),
				),
		);
	const keepUnsent = () => store(localStorage, STORE, { answers: unsent, savedAt: Date.now() });

	const painters = new Set();
	function paint(item) {
		cards.get(item)?.paint();
		for (const painter of painters) painter();
		paintWhy();
		paintBar();
	}

	function change(ref, part) {
		unsent[ref] = { ...answerTo(ref), ...part };
		keepUnsent();
		if (page.isReady) saveSoon();
		paint(itemOf(ref));
	}

	/** The same answer again takes it back. Reasons belong to one answer, so another one starts without. */
	function answer(ref, value) {
		asking = ref;
		change(ref, { value: answerTo(ref).value === value ? null : value, reasons: [] });
	}

	let saveTimer;
	let isSaving = false;
	let trouble = null;
	let retryAfter = 4000;

	function saveSoon(wait = 700) {
		clearTimeout(saveTimer);
		saveTimer = setTimeout(save, wait);
	}

	/** Sends every answer that isn't saved yet. Returns what the site said, or why it failed. */
	async function post(details, options = {}) {
		const sent = { ...unsent };
		const answers = Object.fromEntries(
			Object.entries(sent).filter(([ref]) => !ref.endsWith("/@interest")),
		);
		const interests = Object.fromEntries(
			Object.entries(sent)
				.filter(([ref]) => ref.endsWith("/@interest"))
				.map(([ref, answer]) => [ref.split("/")[0], answer.picks]),
		);
		const response = await fetch(api.feedback, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ answers, interests, ...(details && { details }) }),
			...options,
		}).catch(() => null);
		const result = await response?.json().catch(() => null);
		if (!result) return { error: "Not saved yet. We'll keep trying.", canRetry: true };
		if (result.error) return { ...result, canRetry: response.status === 429 };
		for (const [ref, answer] of Object.entries(sent)) {
			mine[ref] = answer;
			// Someone can change an answer while it is on its way. That one goes out next.
			if (unsent[ref] === answer) delete unsent[ref];
		}
		keepUnsent();
		return result;
	}

	async function save() {
		if (isSaving || Object.keys(unsent).length === 0) return;
		isSaving = true;
		paintBar();
		const result = await post();
		isSaving = false;
		trouble = result.error ? result : null;
		if (result.needsDetails) {
			page.isReady = false;
			trouble = null;
		} else if (result.canRetry) {
			retryAfter = Math.min(retryAfter * 2, 60_000);
			saveSoon(retryAfter);
		} else if (!result.error) {
			retryAfter = 4000;
			if (Object.keys(unsent).length > 0) saveSoon();
		}
		paintBar();
	}

	addEventListener("online", () => page.isReady && saveSoon(0));
	addEventListener("pagehide", () => {
		if (page.isReady && !isSaving && Object.keys(unsent).length > 0) {
			void post(null, { keepalive: true });
		}
	});

	/** The buttons that answer one version. */
	function answerButtons(version, name) {
		const buttons = version.options.map(({ value, label, tone }) =>
			make("button", {
				type: "button",
				className: `answer-button ${tone}`,
				textContent: label,
				onclick: () => answer(version.ref, value),
			}),
		);
		return {
			element: make(
				"div",
				{ className: "answer-buttons", role: "group", ariaLabel: `Your answer to ${name}` },
				buttons,
			),
			buttons,
			paint() {
				const { value } = answerTo(version.ref);
				version.options.forEach((option, at) => {
					buttons[at].setAttribute("aria-pressed", String(option.value === value));
				});
			},
		};
	}

	// ---- Why ---------------------------------------------------------------------------------

	/** The version or pair whose reasons are on the screen. */
	let asking = null;
	const whyButtons = page.reasons.map((reason) =>
		make("button", {
			type: "button",
			className: "quiet",
			textContent: reason,
			onclick: () => {
				const { reasons } = answerTo(asking);
				change(asking, {
					reasons: page.reasons.filter((one) => reasons.includes(one) !== (one === reason)),
				});
			},
		}),
	);
	const whyLabel = make("small", { id: "why" });
	// It sits above the buttons someone just pressed, so nothing moves under their thumb.
	const why = make(
		"div",
		{ className: "why", hidden: true, role: "group", data: { "aria-labelledby": "why" } },
		whyLabel,
		make("div", { className: "picks" }, whyButtons),
	);

	function paintWhy() {
		const { value, reasons } = asking ? answerTo(asking) : EMPTY;
		why.hidden = value === null;
		if (why.hidden) return;
		const { title, versions } = itemOf(asking);
		const older = versions.slice(1).find(({ ref }) => ref === asking);
		const about = asking.includes("+") ? [] : [older ? `${title}, ${older.name}` : title];
		whyLabel.textContent = [...about, "Why? Tap any that fit, or none."].join(". ");
		page.reasons.forEach((reason, at) => {
			whyButtons[at].setAttribute("aria-pressed", String(reasons.includes(reason)));
		});
	}

	function askWhy(ref) {
		asking = ref;
		paintWhy();
	}

	// ---- The grid ----------------------------------------------------------------------------

	const picture = (src, alt = "") =>
		src
			? make("img", { src, alt, loading: "lazy", decoding: "async" })
			: make("span", { className: "blank", ariaHidden: "true" });

	const addressOf = (item) => `/${type}/${item.id}`;

	const PLAYS = { film: "Film", sound: "Sound", page: "Try it", model: "3D" };

	function makeCard(item) {
		const [newest] = item.versions;
		const answers = current(item).map((v) => ({
			...answerButtons(v, `${item.title}, ${v.productKind}`),
			version: v,
		}));
		const news = make("span", { className: "flag news", textContent: "New version", hidden: true });
		const plays = PLAYS[newest.media.find(({ kind }) => PLAYS[kind])?.kind];
		const element = make(
			"article",
			{ className: `item${current(item).length > 1 ? " multi-product" : ""}` },
			make(
				"a",
				{ href: addressOf(item), onclick: onPlainClick(() => open(item)) },
				current(item).length === 1 &&
					make(
						"span",
						{ className: "cover" },
						picture(newest.cover),
						plays && make("span", { className: "flag", textContent: plays }),
						news,
					),
				make("strong", { textContent: item.title }),
				current(item).length > 1 && news,
				make("small", {
					textContent: [
						current(item)
							.map((v) => v.productKind)
							.join(", "),
						item.versions.length > 1 && count(item.versions.length, "version"),
						item.isOnSale && "On sale",
					]
						.filter(Boolean)
						.join(" · "),
				}),
			),
			make(
				"div",
				{ className: "current-products" },
				answers.map((a) =>
					make(
						"div",
						{ className: "stack" },
						current(item).length > 1 &&
							make(
								"a",
								{
									href: addressOf(item),
									onclick: onPlainClick(() => {
										open(item);
										show(item, a.version);
									}),
								},
								picture(a.version.cover),
								a.version.productKind,
							),
						a.element,
					),
				),
			),

			page.hasPairs &&
				make("button", {
					type: "button",
					className: "quiet",
					textContent: "Choose products",
					onclick: () => {
						open(item);
						closerBody.querySelector(".product-picker")?.scrollIntoView();
					},
				}),
		);
		return {
			element,
			paint() {
				for (const part of answers) part.paint();
				element.classList.toggle("answered", isAnswered(item));
				news.hidden = !isNewSinceAnswer(item);
			},
		};
	}

	const cards = new Map(items.map((item) => [item, makeCard(item)]));

	// ---- Filters -----------------------------------------------------------------------------

	const tally = (values) => {
		const counts = new Map();
		for (const value of values.filter(Boolean)) counts.set(value, (counts.get(value) ?? 0) + 1);
		return [...counts].sort(([a], [b]) => a.localeCompare(b));
	};
	const options = items.flatMap(current).flatMap((v) => v.options);
	const labels = new Set(options.map((option) => option.label));
	const answerLabel = (version) => {
		const { value } = answerTo(version.ref);
		return version.options.find((option) => option.value === value)?.label;
	};
	const WHO = { private: "Only me", invited: "People I invite", public: "Anyone with the link" };

	const SHOW = {
		all: { label: "Everything", keeps: () => true },
		done: { label: "What I answered", keeps: isAnswered },
		...Object.fromEntries(
			[...labels].map((label) => [
				`answer-${label}`,
				{
					label: `My answer: ${label}`,
					keeps: (item) => current(item).some((v) => answerLabel(v) === label),
				},
			]),
		),
		changed: { label: "New version since my answer", keeps: isNewSinceAnswer },
		versions: { label: "More than one version", keeps: ({ versions }) => versions.length > 1 },
	};

	// The same order until the page closes, so nothing jumps while someone answers.
	const luck = new Map(items.map((item) => [item, Math.random()]));
	const byTitle = (a, b) => a.title.localeCompare(b.title);
	const SORT = {
		new: { label: "Newest first", order: (a, b) => b.made.localeCompare(a.made) || byTitle(a, b) },
		old: { label: "Oldest first", order: (a, b) => a.made.localeCompare(b.made) || byTitle(a, b) },
		title: { label: "A to Z", order: byTitle },
		mix: { label: "Mix it up", order: (a, b) => luck.get(a) - luck.get(b) },
	};

	const START = { q: "", kind: "", set: "", show: "all", who: "", sort: "new", hide: "" };
	const remembered = stored(localStorage, VIEW) ?? {};
	const view = { ...START };

	function readAddress() {
		const asked = new URLSearchParams(location.search);
		const base = asked.size > 0 ? {} : remembered;
		for (const name of Object.keys(START))
			view[name] = asked.get(name) ?? base[name] ?? START[name];
		// Old bookmarks used the value and showed the last label for that value.
		const old = options.findLast((option) => view.show === `is-${option.value}`);
		if (old) view.show = `answer-${old.label}`;
		if (!SHOW[view.show]) view.show = "all";
		if (!SORT[view.sort]) view.sort = "new";
	}

	const filterQuery = () => {
		const asked = Object.entries(view).filter(([name, value]) => value !== START[name]);
		return asked.length > 0 ? `?${new URLSearchParams(asked)}` : "";
	};

	const words = new Map(
		items.map((item) => [
			item,
			[
				item.title,
				item.kind,
				item.set,
				...item.versions.flatMap((v) => [v.productKind, v.about, v.details]),
			]
				.join(" ")
				.toLowerCase(),
		]),
	);

	function matching() {
		const asked = view.q.toLowerCase().split(/\s+/).filter(Boolean);
		return items
			.filter(
				(item) =>
					(!view.kind || current(item).some((v) => v.productKind === view.kind)) &&
					(!view.set || item.set === view.set) &&
					(!view.who || item.visibility === view.who) &&
					!(view.hide && isAnswered(item)) &&
					SHOW[view.show].keeps(item) &&
					asked.every((word) => words.get(item).includes(word)),
			)
			.sort(SORT[view.sort].order);
	}

	let list = [];
	const grid = make("div", { className: "grid" });
	const found = make("p", { className: "found", data: { "aria-live": "polite" } });
	const nothing = make("div", { className: "card stack", hidden: true });

	function draw() {
		list = matching();
		grid.replaceChildren(...list.map((item) => cards.get(item).element));
		for (const item of list) cards.get(item).paint();
		const isAll = list.length === items.length;
		found.textContent = isAll ? count(items.length, "thing") : `${list.length} of ${items.length}`;
		nothing.hidden = list.length > 0;
		const isDone = view.hide && items.every(isAnswered);
		nothing.replaceChildren(
			make("strong", {
				textContent: isDone ? "You've answered everything here." : "Nothing matches.",
			}),
			make("button", {
				type: "button",
				className: "quiet",
				textContent: isDone ? "Show it all again" : "Clear the filters",
				onclick: () => {
					Object.assign(view, START, { sort: view.sort });
					showFilters();
					filter();
				},
			}),
		);
		oneByOne.disabled = list.length === 0;
	}

	function filter() {
		store(localStorage, VIEW, { sort: view.sort, hide: view.hide });
		history.replaceState(history.state, "", `/${type}${filterQuery()}`);
		draw();
	}

	const inputs = {};
	const select = (name, label, choices) => {
		if (choices.length < 2) return null;
		inputs[name] = make(
			"select",
			{
				onchange: () => {
					view[name] = inputs[name].value;
					if (name === "show" && view.show !== "all") view.hide = "";
					showFilters();
					filter();
				},
			},
			choices.map(([value, text]) => make("option", { value, textContent: text })),
		);
		return make("label", { className: "field" }, label, inputs[name]);
	};
	inputs.q = make("input", {
		type: "search",
		placeholder: "Search",
		ariaLabel: `Search ${typeTitle}`,
		oninput: () => {
			view.q = inputs.q.value;
			filter();
		},
	});
	inputs.hide = make("input", {
		type: "checkbox",
		onchange: () => {
			view.hide = inputs.hide.checked ? "1" : "";
			if (view.hide) view.show = "all";
			showFilters();
			filter();
		},
	});

	/** Nothing to choose when everything here is the same. */
	const withAll = (label, counts, names = {}) =>
		counts.length > 1
			? [["", label], ...counts.map(([value, n]) => [value, `${names[value] ?? value} (${n})`])]
			: [];

	const oneByOne = make("button", {
		type: "button",
		textContent: "Go one at a time",
		onclick: () => open(list.find((item) => !isAnswered(item)) ?? list[0]),
	});
	const WHICH = "Which one would you buy?";
	const pairs = page.hasPairs ? pairsIn(items) : [];
	const isWide = matchMedia("(min-width: 760px)");
	const filters = make(
		"details",
		{ className: "filters" },
		make("summary", { textContent: "Filter and sort" }),
		select(
			"kind",
			"Kind",
			withAll(
				"Every kind",
				tally(items.flatMap((item) => [...new Set(current(item).map((v) => v.productKind))])),
			),
		),
		select("set", "From", withAll("Everywhere", tally(items.map((item) => item.set)))),
		select(
			"show",
			"Show",
			Object.entries(SHOW).map(([value, { label }]) => [value, label]),
		),
		select(
			"who",
			"Who can see it",
			withAll("Doesn't matter", tally(items.map((item) => item.visibility)), WHO),
		),
		select(
			"sort",
			"Sort",
			Object.entries(SORT).map(([value, { label }]) => [value, label]),
		),
	);
	const toolbar = make(
		"div",
		{ className: "toolbar" },
		inputs.q,
		filters,
		make(
			"div",
			{ className: "row" },
			make("label", { className: "choice" }, inputs.hide, "Hide what I answered"),
			found,
			oneByOne,
			pairs.some(({ length }) => length > 0) &&
				make("button", {
					type: "button",
					className: "quiet",
					textContent: WHICH,
					onclick: openPairs,
				}),
		),
	);

	// A phone has no room for the filters above the work, unless they're in use.
	const FOLDED = ["kind", "set", "show", "who"];
	const unfold = () => {
		filters.open = isWide.matches || FOLDED.some((name) => view[name] !== START[name]);
	};
	isWide.addEventListener("change", unfold);

	function showFilters() {
		for (const [name, input] of Object.entries(inputs)) {
			if (name === "hide") input.checked = Boolean(view.hide);
			else if (input.value !== view[name]) input.value = view[name];
		}
	}

	// ---- One item up close -------------------------------------------------------------------

	const closer = make("dialog", { className: "closer", ariaLabel: "One item" });
	const closerBody = make("div", { className: "closer-body" });
	let shown = null;
	let closing = false;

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

	/** The favorites and the note for one version. */
	function moreToSay(version) {
		const picks = version.picks.map((pick) =>
			make("button", {
				type: "button",
				className: "quiet",
				textContent: pick,
				onclick: () => {
					const chosen = new Set(answerTo(version.ref).picks);
					if (!chosen.delete(pick)) chosen.add(pick);
					change(version.ref, { picks: [...chosen] });
				},
			}),
		);
		const note = make("textarea", {
			rows: 3,
			maxLength: 1000,
			placeholder: "What works? What would you change?",
			oninput: () => change(version.ref, { note: note.value }),
		});
		const element = make(
			"div",
			{ className: "stack" },
			picks.length > 0 &&
				make(
					"div",
					{ className: "stack" },
					make("span", { textContent: version.picksLabel }),
					make("div", { className: "picks", role: "group", ariaLabel: version.picksLabel }, picks),
				),
			make("label", { className: "stack" }, "Anything to add?", note),
		);
		return {
			element,
			paint() {
				const answer = answerTo(version.ref);
				version.picks.forEach((pick, at) => {
					picks[at].setAttribute("aria-pressed", String(answer.picks.includes(pick)));
				});
				if (note.value !== answer.note) note.value = answer.note;
			},
		};
	}

	/** Every version next to the others, each with its own answer. */
	function sideBySide(item) {
		const parts = item.versions.map((version) => answerButtons(version, version.name));
		const covers = [];
		function showCover({ name, media: [first], cover }) {
			const image = picture(cover, first.alt);
			if (!cover) return image;
			const at = covers.length;
			covers.push({ alt: `${name}. ${first.alt}`, src: cover, full: first.full });
			return make(
				"a",
				{
					className: "opens",
					href: first.full ?? cover,
					target: "_blank",
					onclick: onPlainClick(() => openPictures(covers, at)),
				},
				image,
			);
		}
		return {
			element: make(
				"div",
				{ className: "side-by-side" },
				item.versions.map((version, at) =>
					make(
						"article",
						{ className: "stack" },
						make("h3", { textContent: version.name }),
						showCover(version),
						parts[at].element,
						reasons(version),
					),
				),
			),
			paint: () => {
				for (const part of parts) part.paint();
			},
		};
	}

	function drawCloser() {
		const { item, version, isSideBySide } = shown;
		const at = list.indexOf(item);
		const parts = [];
		const use = (part) => {
			parts.push(part);
			return part.element;
		};
		const step = (by, label) =>
			make("button", {
				type: "button",
				className: "quiet",
				textContent: label,
				disabled: at < 0 || !list[at + by],
				onclick: () => move(by),
			});
		const answers = answerButtons(version, item.title);
		shown.answers = answers;
		const tabs =
			item.versions.length > 1 &&
			make(
				"div",
				{ className: "versions", role: "group", ariaLabel: "Versions" },
				item.versions.map((each) =>
					make(
						"button",
						{
							type: "button",
							className: "quiet",
							onclick: () => show(item, each),
							data: { "aria-pressed": String(!isSideBySide && each === version) },
						},
						picture(each.cover),
						each.name,
					),
				),
				make("button", {
					type: "button",
					className: "quiet",
					textContent: "Side by side",
					onclick: () => show(item, version, true),
					data: { "aria-pressed": String(Boolean(isSideBySide)) },
				}),
			);
		const copy = make("button", {
			type: "button",
			className: "quiet",
			textContent: "Copy link",
			onclick: async () => {
				await navigator.clipboard.writeText(location.origin + addressOf(item));
				copy.textContent = "Copied";
			},
		});
		const about = make(
			"div",
			{ className: "stack about" },
			make("h2", { textContent: item.title }),
			make("small", {
				textContent: [version.productKind, `Made ${version.made}`, item.set && `From ${item.set}`]
					.filter(Boolean)
					.join(" · "),
			}),
			version.about && make("p", { textContent: version.about }),
			version.details && make("p", { className: "muted", textContent: version.details }),
			reasons(version),
			use(moreToSay(version)),
			page.dashboard &&
				make(
					"div",
					{ className: "only-you stack" },
					make("strong", { textContent: "Only you see this" }),
					version.isHeld &&
						make("p", { textContent: "People can't see this version until you show it to them." }),
					item.said && make("p", { textContent: item.said }),
					make(
						"p",
						{},
						`Who can see it: ${WHO[item.visibility]}. `,
						make("a", {
							href: `${page.dashboard}/works/${type}/${item.id}`,
							textContent: "Change",
						}),
					),
				),
			copy,
		);
		closerBody.replaceChildren(
			make(
				"header",
				{ className: "closer-top" },
				make("span", { textContent: at < 0 ? typeTitle : `${at + 1} of ${list.length}` }),
				!isSideBySide &&
					make("small", {
						className: "keys",
						textContent: `Keys: ← → to move, 1 to ${version.options.length} to answer`,
					}),
				make("button", {
					type: "button",
					className: "quiet",
					textContent: "Close",
					onclick: () => closer.close(),
				}),
			),
			make(
				"div",
				{ className: "closer-main", tabIndex: -1 },
				tabs,
				isSideBySide
					? use(sideBySide(item))
					: make(
							"div",
							{ className: "closer-parts" },
							make("div", { className: "media" }, showMedia(version.media)),
							about,
						),
				page.hasPairs &&
					use(
						productPicker(
							item,
							page.catalog ?? [],
							() => answerTo(`${item.id}/@interest`).picks,
							(picks) => change(`${item.id}/@interest`, { picks }),
						),
					),
			),
			make(
				"footer",
				{ className: "closer-bottom" },
				why,
				step(-1, "Back"),
				isSideBySide ? make("span", { textContent: "Answer the ones you like" }) : use(answers),
				step(1, "Next"),
			),
		);
		painters.clear();
		for (const part of parts) {
			painters.add(part.paint);
			part.paint();
		}
		askWhy(isSideBySide ? null : version.ref);
		// The next picture is ready before anyone asks for it.
		const next = list[at + 1]?.versions[0].media[0];
		if (next?.kind === "picture") new Image().src = next.src;
	}

	function show(item, version = item.versions[0], isSideBySide = false) {
		closing = false;
		shown = { item, version, isSideBySide };
		document.title = `${item.title} · TWO Feedback`;
		drawCloser();
		if (!closer.open) {
			// Everything outside an open dialog is out of reach, so the bar moves in.
			closer.append(bar);
			closer.showModal();
		}
		closerBody.querySelector(".closer-main").focus({ preventScroll: true });
	}

	function open(item) {
		history.pushState({ isOpen: true }, "", addressOf(item) + filterQuery());
		show(item);
	}

	function move(by) {
		const at = list.indexOf(shown.item);
		if (at < 0) return;
		const item = list[at + by];
		if (!item) return;
		history.replaceState(history.state, "", addressOf(item) + filterQuery());
		show(item);
	}

	closer.append(closerBody);
	closer.addEventListener("close", () => {
		painters.clear();
		cards.get(shown.item)?.element.scrollIntoView({ block: "nearest" });
		closerBody.replaceChildren();
		putBarBack();
		shown = null;
		document.title = `${typeTitle} · TWO Feedback`;
		// Back closes the item too, so an item opened here takes its step in the history along.
		if (history.state?.isOpen) history.back();
		else if (history.state?.viewer) closing = true;
		else history.replaceState(null, "", `/${type}${filterQuery()}`);
	});

	addEventListener("popstate", () => {
		if (closing) {
			closing = false;
			if (!closer.open) history.replaceState(null, "", `/${type}${filterQuery()}`);
			return;
		}
		const item = byId.get(location.pathname.split("/")[2]);
		if (item) {
			if (shown?.item !== item) show(item);
		} else if (closer.open) {
			history.replaceState(null, "", location.href);
			closer.close();
		}
	});

	addEventListener("keydown", (event) => {
		if (!shown || event.ctrlKey || event.metaKey || event.altKey) return;
		if (event.target.closest?.("textarea, input, select, video, audio, iframe")) return;
		if (event.key === "ArrowRight") move(1);
		else if (event.key === "ArrowLeft") move(-1);
		else if (/^[1-5]$/.test(event.key) && !shown.isSideBySide) {
			shown.answers.buttons[Number(event.key) - 1]?.click();
		}
	});

	// ---- Which one would you buy? ------------------------------------------------------------

	const chooser = make("dialog", { className: "closer chooser", ariaLabel: WHICH });
	const chooserBody = make("div", { className: "closer-body" });
	/** Pairs someone saw since the page opened. A skipped one doesn't come back until the next visit. */
	const seen = new Set();

	function askPair() {
		const pair = pickPair(pairs, ({ ref }) => !seen.has(ref) && isEmpty(answerTo(ref)));
		painters.clear();
		askWhy(pair?.ref ?? null);
		const buttons = [];
		const choose = (choice, className, ...inside) => {
			const button = make(
				"button",
				{ type: "button", className, onclick: () => answer(pair.ref, choice) },
				...inside,
			);
			buttons.push([choice, button]);
			return button;
		};
		const next = make("button", { type: "button", onclick: askPair });
		chooserBody.replaceChildren(
			make(
				"header",
				{ className: "closer-top" },
				make("h2", { textContent: WHICH }),
				make("button", {
					type: "button",
					className: "quiet",
					textContent: "Close",
					onclick: () => chooser.close(),
				}),
			),
			make(
				"div",
				{ className: "closer-main", tabIndex: -1 },
				pair
					? make(
							"div",
							{ className: "pair", role: "group", ariaLabel: WHICH },
							pair.sides.map(({ item, version, choice }) =>
								choose(
									choice,
									"quiet",
									picture(version.cover, version.media[0].alt),
									make("strong", { textContent: item.title }),
									make("small", { textContent: version.details || version.productKind }),
								),
							),
						)
					: make("p", { textContent: "That's every pair for now. Thank you." }),
			),
			...(pair
				? [
						make(
							"footer",
							{ className: "closer-bottom" },
							why,
							choose("neither", "quiet", "Neither"),
							next,
						),
					]
				: []),
		);
		if (pair) {
			seen.add(pair.ref);
			const paintPair = () => {
				const { value } = answerTo(pair.ref);
				for (const [choice, button] of buttons) {
					button.setAttribute("aria-pressed", String(choice === value));
				}
				next.textContent = value === null ? "Skip" : "Next";
				next.className = value === null ? "quiet" : "";
			};
			painters.add(paintPair);
			paintPair();
		}
		chooserBody.querySelector(".closer-main").focus({ preventScroll: true });
	}

	function openPairs() {
		chooser.append(bar);
		chooser.showModal();
		askPair();
	}

	chooser.append(chooserBody);
	chooser.addEventListener("close", () => {
		painters.clear();
		chooserBody.replaceChildren();
		putBarBack();
	});

	// ---- Sending for the first time ----------------------------------------------------------

	const status = make("p", { data: { "aria-live": "polite" } });
	const progress = make("progress", { max: items.length, ariaLabel: "Answered" });
	const send = make("button", {
		type: "button",
		textContent: "Send",
		onclick: () => introduce(),
	});
	const reload = make("button", {
		type: "button",
		className: "quiet",
		textContent: "Reload",
		onclick: () => location.reload(),
	});
	const bar = make("div", { className: "bar" }, why, progress, status, reload, send);

	function putBarBack() {
		askWhy(null);
		bar.prepend(why);
		document.body.append(bar);
	}

	function paintBar() {
		const answered = items.filter(isAnswered).length;
		const waiting = Object.keys(unsent).length;
		progress.value = answered;
		send.hidden = page.isReady || waiting === 0;
		reload.hidden = !trouble || trouble.canRetry;
		const state = page.isReady
			? trouble?.error ||
				(isSaving || waiting > 0
					? "Saving…"
					: Object.values(mine).some((one) => !isEmpty(one)) && "Saved")
			: waiting > 0 && "Not sent yet";
		status.textContent = [`${answered} of ${items.length} answered`, state]
			.filter(Boolean)
			.join(". ");
	}

	const form = make("dialog", { className: "send", ariaLabel: "Send your feedback" });

	const field = (label, props) => {
		const input = make("input", props);
		return [make("label", { className: "stack" }, label, input), input];
	};

	function introduce() {
		const { me } = page;
		const known = me ?? stored(sessionStorage, "feedback/me") ?? { name: "", email: "" };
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
			const check = page.emails ? " We'll email you to check it's you." : "";
			emailLabel.append(
				make("small", { textContent: `So we know which feedback is yours.${check}` }),
			);
		}
		const mayTakePart = make("input", { type: "checkbox", required: true });
		const updates = make("input", { type: "checkbox", checked: Boolean(me?.updates) });
		const updatesLabel = make(
			"label",
			{ className: "choice" },
			updates,
			"Email me when there's something new. I can stop these at any time.",
		);
		updatesLabel.hidden = !page.emails;
		const human = make("div");
		const problem = make("p", { role: "alert" });
		const submit = make("button", { textContent: "Send my feedback" });
		const body = make(
			"form",
			{ className: "stack" },
			make("h2", { textContent: "Send your feedback" }),
			make("p", {
				textContent: "We only ask this once. After that, every answer saves by itself.",
			}),
			nameLabel,
			emailLabel,
			make(
				"label",
				{ className: "choice" },
				mayTakePart,
				"I'm 18 or older and live outside the UK and Europe",
			),
			updatesLabel,
			make(
				"small",
				{},
				"Rick and our AI helper review your feedback. Please leave personal details out of your answers and notes. ",
				make("a", { href: "/privacy", target: "_blank", textContent: "What we do with it" }),
			),
			human,
			problem,
			make(
				"div",
				{ className: "row" },
				submit,
				make("button", {
					type: "button",
					className: "quiet",
					textContent: "Not yet",
					onclick: () => form.close(),
				}),
			),
		);
		body.addEventListener("submit", async (event) => {
			event.preventDefault();
			submit.disabled = true;
			problem.textContent = "";
			const who = { name: name.value.trim(), email: email.value.trim() };
			const result = await post({
				...who,
				updates: updates.checked,
				mayTakePart: mayTakePart.checked,
				...(page.turnstile && { turnstile: window.turnstile?.getResponse(human) }),
			});
			submit.disabled = false;
			if (result.error) {
				problem.textContent = result.canRetry
					? "That didn't go through. Check your connection and try again."
					: result.error;
				if (human.childElementCount > 0) window.turnstile?.reset(human);
				return;
			}
			page.isReady = true;
			trouble = null;
			store(sessionStorage, "feedback/me", who);
			paintBar();
			form.replaceChildren(thanks(who, result.emailed));
		});
		form.replaceChildren(body);
		form.showModal();
		if (page.turnstile) checkHuman(human);
	}

	const thanks = ({ name, email }, emailed) =>
		make(
			"div",
			{ className: "stack" },
			make("h2", { textContent: `Thanks, ${name}.` }),
			make("p", {
				textContent: emailed
					? `Check ${email} and press the button in our email, so we know it's you. You can keep going here in the meantime.`
					: "We have your feedback. Keep going if you like. Every answer now saves by itself.",
			}),
			make("button", { type: "button", textContent: "Keep going", onclick: () => form.close() }),
		);

	let checkLoad;
	function checkHuman(box) {
		checkLoad ??= new Promise((resolve, reject) => {
			const src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
			document.head.append(make("script", { src, onload: resolve, onerror: reject }));
		});
		checkLoad.then(
			() => window.turnstile.render(box, { sitekey: page.turnstile, theme: "dark" }),
			(error) => {
				checkLoad = null;
				console.error(error);
			},
		);
	}

	// ---- Start -------------------------------------------------------------------------------

	readAddress();
	root.replaceChildren(toolbar, grid, nothing);
	// The bar and the dialogs sit outside the page's column.
	document.body.append(bar, closer, chooser, form);
	showFilters();
	unfold();
	draw();
	paintBar();
	const asked = byId.get(location.pathname.split("/")[2]);
	if (asked) {
		if (!history.state?.viewer) history.replaceState(null, "", location.href);
		show(asked);
	}
	if (page.isReady && Object.keys(unsent).length > 0) saveSoon();
}

clearOldAnswers();
const response = await fetch(api.items).catch(() => null);
const page = await response?.json().catch(() => null);
if (page?.items) start(page);
else {
	root.replaceChildren(
		make("p", {
			role: "alert",
			textContent: page?.error ?? "We couldn't load this page. Reload it to try again.",
		}),
	);
}
