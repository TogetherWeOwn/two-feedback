const PATTERNS: [RegExp, string][] = [
	[/[^\s@]+@[^\s@]+\.[^\s@]+/g, "[email]"],
	[/\b(?:https?:\/\/|www\.)\S+|\b[\w-]+(?:\.[\w-]+)+\/\S*/gi, "[link]"],
	[/(?<!\w)@\w[\w.]*/g, "[account]"],
	[/\+?\d[\d\s().-]{5,}\d/g, "[number]"],
];

/**
 * Takes a guest's name and contact details out of what they wrote. It can miss some, and the
 * privacy page says so. A single letter stays, or a guest called A would empty every sentence.
 */
export function hideDetails(text: string, name: string | null) {
	const names = (name ?? "")
		.normalize("NFC")
		.split(/[^\p{L}\p{M}\p{N}]+/u)
		.filter((part) => part.length > 1 && /\p{L}/u.test(part));
	const hidden = PATTERNS.reduce(
		(rest, [pattern, label]) => rest.replace(pattern, label),
		text.normalize("NFC"),
	);
	if (names.length === 0) return hidden;

	// A name can overlap another name or itself across a combining mark.
	const matches: { start: number; end: number }[] = [];
	for (const part of names) {
		const pattern = new RegExp(
			`(?<![\\p{L}\\p{N}[])(?=${RegExp.escape(part)}(?![\\p{L}\\p{N}\\]]))`,
			"giu",
		);
		for (const { index } of hidden.matchAll(pattern)) {
			matches.push({ start: index, end: index + part.length });
		}
	}

	let result = "";
	let cursor = 0;
	for (const { start, end } of matches.sort((a, b) => a.start - b.start)) {
		if (start >= cursor) result += `${hidden.slice(cursor, start)}[name]`;
		cursor = Math.max(cursor, end);
	}
	return result + hidden.slice(cursor);
}
