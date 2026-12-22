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
	const anyName = names.map((part) => RegExp.escape(part)).join("|");
	return hidden.replace(
		new RegExp(`(?<![\\p{L}\\p{N}[])(?:${anyName})(?![\\p{L}\\p{N}\\]])`, "giu"),
		"[name]",
	);
}
