// Which two versions we ask someone to choose between, and which unsent answers are still good.

export const EMPTY = { value: null, picks: [], note: "", reasons: [] };

/** The lower id comes first, so a pair has one name and "first" means the same however it is shown. */
function makePair(a, b) {
	const sides = [a, b].sort((x, y) => x.version.id - y.version.id);
	return {
		ref: sides.map(({ version }) => version.ref).join("+"),
		sides: [
			{ ...sides[0], choice: "first" },
			{ ...sides[1], choice: "second" },
		],
	};
}

/** Two groups of pairs: versions of one item, and the newest versions of items of one kind. */
export function pairsIn(items) {
	const eachPair = (all) => {
		const seen = all.filter(({ version }) => version.cover);
		return seen.flatMap((a, at) => seen.slice(at + 1).map((b) => makePair(a, b)));
	};
	const kinds = Map.groupBy(items, ({ kind }) => kind);
	return [
		items.flatMap((item) => eachPair(item.versions.map((version) => ({ item, version })))),
		[...kinds.values()].flatMap((same) =>
			eachPair(same.map((item) => ({ item, version: item.versions[0] }))),
		),
	];
}

/** One open pair with its sides in a random order. Both groups get an equal chance. */
export function pickPair(groups, isOpen) {
	const pick = (list) => list[Math.floor(Math.random() * list.length)];
	const pair = pick(
		pick(groups.map((pairs) => pairs.filter(isOpen)).filter(({ length }) => length > 0)) ?? [],
	);
	return pair && { ...pair, sides: Math.random() < 0.5 ? pair.sides : pair.sides.toReversed() };
}

function canAnswer(ref, items, hasPairs) {
	const named = ref
		.split("+")
		.map((one) => items.find(({ versions }) => versions.some((version) => version.ref === one)));
	if (named.includes(undefined)) return false;
	return named.length === 1 || (hasPairs && named[0].kind === named[1].kind);
}

/**
 * The unsent answers this browser kept, without those about something hidden now or a pair of two
 * kinds. The site would refuse everything sent with them. Drafts from before reasons get none.
 */
export function readDrafts(saved, items, hasPairs) {
	return Object.fromEntries(
		Object.entries(saved ?? {})
			.filter(([ref]) => canAnswer(ref, items, hasPairs))
			.map(([ref, answer]) => [ref, { ...EMPTY, ...answer }]),
	);
}
