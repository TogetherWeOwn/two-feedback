import type { Product } from "./catalog.ts";
import { isMine, type Matched, MINE, type Vote } from "./feedback.ts";
import { type Item, mayOpen } from "./items.ts";
import type { Viewer } from "./people.ts";

export async function interestsOf(db: D1Database, viewer: Viewer, type: string) {
	const { results } = await db
		.prepare(`SELECT i.slug, f.picks FROM feedback f JOIN items i ON i.id = f.interest_item_id
 WHERE ${MINE} AND i.type = ?3 AND i.visibility IN (SELECT value FROM json_each(?4))
 AND EXISTS (SELECT 1 FROM versions WHERE item_id = i.id AND is_held <= ?5) ORDER BY f.updated_at`)
		.bind(...isMine(viewer), type, mayOpen(viewer), viewer.person?.is_owner ?? 0)
		.all<{ slug: string; picks: string }>();
	return Object.fromEntries(results.map((r) => [r.slug, JSON.parse(r.picks) as string[]]));
}

export function matchInterests(
	items: Item[],
	asked: Record<string, string[]>,
	products: Product[],
	prior: Record<string, string[]>,
) {
	const matched: Matched[] = [];
	for (const [slug, keys] of Object.entries(asked)) {
		const item = items.find((i) => i.slug === slug && i.type === "merch");
		if (
			!item ||
			keys.some(
				(key) => !products.some((p) => p.key === key && p.available) && !prior[slug]?.includes(key),
			)
		)
			return null;
		matched.push({
			item: item.id,
			version: null,
			opponent: null,
			value: null,
			picks: [...new Set(keys)].sort(),
			note: "",
			reasons: [],
		});
	}
	return matched;
}

/** Each respondent counts once per product, even across pending and confirmed device rows. */
export function interestResults(item: Item, votes: Vote[], products: Product[]) {
	const preferred = new Map<number, Vote>();
	for (const vote of votes
		.filter((v) => v.interest_item_id === item.id)
		.sort(
			(a, b) => b.is_confirmed - a.is_confirmed || b.updated_at - a.updated_at || b.id - a.id,
		)) {
		const person = vote.person_id ?? -vote.id;
		if (!preferred.has(person)) preferred.set(person, vote);
	}
	const mine = [...preferred.values()];
	const groups = new Map<string, Set<number>>();
	for (const vote of mine)
		for (const key of JSON.parse(vote.picks) as string[]) {
			const people = groups.get(key) ?? new Set<number>();
			people.add(vote.person_id ?? -vote.id);
			groups.set(key, people);
		}
	return [...groups]
		.map(([key, people]) => {
			const p = products.find((p) => p.key === key);
			return {
				key,
				productType: p?.name ?? key,
				approvedCount: people.size,
				blueprintIds: p?.blueprintIds ?? [],
				available: p?.available ?? false,
			};
		})
		.sort((a, b) => a.key.localeCompare(b.key));
}
