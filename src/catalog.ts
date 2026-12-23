import { z } from "zod";
import { sha256 } from "./people.ts";

// Catalog v1 schema: https://developers.printify.com/#catalog. Extra fields are ignored.
const Blueprint = z.object({
	id: z.int().positive(),
	title: z.string().trim().min(1).max(500),
	brand: z.string().max(200),
	// Some shirts have over 400 photos, one for each color and side.
	images: z.array(z.string().max(2048)).min(1).max(5000),
});
export type Product = {
	key: string;
	name: string;
	kind: string;
	blueprintIds: number[];
	search: string;
	image: string | null;
	available: boolean;
};
// Ordered, explicit rules: specific products precede broad clothing words. Keys are permanent.
const RULES: [string, string, string, RegExp][] = [
	["watch-band", "Watch band", "Tech", /\bwatch[ -]?bands?\b/i],
	["plush-toy", "Plush toy", "Toys", /\b(plush toys?|stuffed animals?|teddy bears?)\b/i],
	["bib", "Bib", "Clothing", /\bbibs?\b/i],
	["robe", "Robe", "Clothing", /\brobes?\b/i],
	["pajamas", "Pajamas", "Clothing", /\bpajamas?\b/i],
	["bodysuit", "Baby bodysuit", "Baby & kids", /\b(bodysuit|onesie)s?\b|\binfant.*one[ -]piece\b/i],
	[
		"pillowcase",
		"Pillowcase",
		"Home",
		/\bpillow[ -]?cases?\b|\b(pillow|cushion) (covers?|shams?)\b/i,
	],
	["pillow", "Pillow", "Home", /\b(pillow|cushion)s?\b/i],
	["blanket", "Blanket", "Home", /\b(blanket|quilt)s?\b/i],
	["towel", "Towel", "Home", /\btowels?\b/i],
	["jacket", "Jacket", "Clothing", /\b(jacket|windbreaker)\b/i],
	["wall-decal", "Wall decal", "Home", /\bwall decals?\b/i],

	["headband", "Headband", "Hats & accessories", /\bhead\s?bands?\b/i],
	["beanie", "Beanie", "Hats & accessories", /\b(beanie|knit cap|bobble hat)s?\b/i],
	["dress", "Dress", "Clothing", /\bdress(es)?\b/i],
	["polo", "Polo", "Clothing", /\bpolo\b/i],
	["tank", "Tank top", "Clothing", /\b(tank|singlet)\b/i],
	["hoodie", "Hoodie", "Clothing", /\bhoodies?\b|\bhooded\b.*\bsweatshirts?\b/i],
	["sweatshirt", "Sweatshirt", "Clothing", /\bsweatshirts?\b/i],
	[
		"long-sleeve",
		"Long sleeve shirt",
		"Clothing",
		/^(?=.*\blong[ -]?sleeve\b)(?=.*\b(shirts?|t[ -]?shirts?|tees?)\b)/i,
	],
	["t-shirt", "T-shirt", "Clothing", /\b(t[ -]?shirts?|tees?)\b/i],
	["shorts", "Shorts", "Clothing", /\bshorts\b/i],
	["pants", "Pants", "Clothing", /\b(pants|joggers|leggings|trousers)\b/i],
	["socks", "Socks", "Clothing", /\bsocks?\b/i],
	["hat", "Hat", "Hats & accessories", /\b(hats?|caps?|visor)\b/i],
	["tote", "Tote bag", "Bags", /\btote\b/i],
	["backpack", "Backpack", "Bags", /\bbackpacks?\b/i],
	["mug", "Mug", "Drinkware", /\bmugs?\b/i],
	["tumbler", "Tumbler", "Drinkware", /\b(tumbler|travel cup)s?\b/i],
	["bottle", "Water bottle", "Drinkware", /\b(water|sport|insulated)[ -]?bottles?\b/i],
	["sticker", "Sticker", "Stationery", /\b(sticker|decal)s?\b/i],
	["notebook", "Notebook", "Stationery", /\b(notebook|journal)s?\b/i],
	["poster", "Poster", "Home", /\bposters?\b/i],
	["candle", "Candle", "Home", /\bcandles?\b/i],
	[
		"phone-case",
		"Phone case",
		"Tech",
		/\b(phone|iphone|samsung).*case|\bcase.*(phone|iphone|samsung)/i,
	],
	["mouse-pad", "Mouse pad", "Tech", /\b(mouse\s?pad|desk mat|gaming pad)s?\b/i],
	["apron", "Apron", "Clothing", /\baprons?\b/i],
	["jersey", "Jersey", "Clothing", /\bjerseys?\b/i],
	["scarf", "Scarf", "Hats & accessories", /\b(scarf|scarves)\b/i],
	["bandana", "Bandana", "Hats & accessories", /\bbandanas?\b/i],
	["pouch", "Pouch", "Bags", /\b(pouch|cosmetic bag|makeup bag)\b/i],
	["duffel", "Duffel bag", "Bags", /\b(duffel|duffle)\b/i],
	["lunch-bag", "Lunch bag", "Bags", /\blunch bag\b/i],
	["cup", "Cup", "Drinkware", /\bcups?\b/i],
	[
		"glass",
		"Glass",
		"Drinkware",
		/\b(bar|wine|champagne|pint|whiskey|whisky|beer|shot|mixing).*glass/i,
	],
	["can-cooler", "Can cooler", "Drinkware", /\b(can cooler|can holder|beverage holder)\b/i],
	["coaster", "Coaster", "Home", /\bcoasters?\b/i],
	["ornament", "Ornament", "Home", /\b(ornament|bauble)s?\b/i],
	["stocking", "Christmas stocking", "Home", /\bchristmas stocking/i],
	["clock", "Clock", "Home", /\bclocks?\b/i],
	["rug", "Rug", "Home", /\brugs?\b/i],
	["bath-mat", "Bath mat", "Home", /\bbath mat\b/i],
	["cutting-board", "Cutting board", "Home", /\bcutting board\b/i],
	["magnet", "Magnet", "Stationery", /\bmagnets?\b/i],
	["pin", "Pin", "Hats & accessories", /\b(pin button|lapel pin|pin badge)/i],
	["keyring", "Keyring", "Hats & accessories", /\b(keyring|keychain|key chain)/i],
	["bookmark", "Bookmark", "Stationery", /\bbookmarks?\b/i],
	["calendar", "Calendar", "Stationery", /\bcalendars?\b/i],
	["card", "Card", "Stationery", /\b(greeting card|postcard|business card)/i],
	["earbud-case", "Earbud case", "Tech", /\bairpods?\b/i],
	[
		"canvas",
		"Canvas print",
		"Home",
		/^(?=.*\bcanvas\b)(?=.*\b(prints?|art|wraps?|stretched|framed|tile|classic|eco|wood)\b)/i,
	],
];

/** Keep audience and product purpose separate from material and style words. */
function classify(title: string, id: number) {
	const words = title.normalize("NFKC").replaceAll("’", "'");
	const rule = RULES.find(([, , , match]) => match.test(words));
	if (!rule) return [`blueprint-${id}`, title, "More products"] as const;
	const [key, name, kind] = rule;
	if (kind !== "Clothing" && kind !== "Hats & accessories") return [key, name, kind] as const;
	if (/\b(pets?|dogs?|cats?)\b/i.test(words))
		return [`pet-${key}`, `Pet ${name.toLowerCase()}`, "Pets"] as const;
	// "Women's Baby Tee" and "Women's Baby Rib Tank" are adult styles.
	if (/\b(women'?s|men'?s|unisex|adult|ladies)\b/i.test(words)) return [key, name, kind] as const;
	if (/\b(bab(y|ies)|infants?|newborns?)\b/i.test(words))
		return [`baby-${key}`, `Baby ${name.toLowerCase()}`, "Baby & kids"] as const;
	if (/\b(kids?|youth|children'?s?|toddlers?|boys?|girls?|juniors?)\b/i.test(words))
		return [`kids-${key}`, `Kids' ${name.toLowerCase()}`, "Baby & kids"] as const;
	return [key, name, kind] as const;
}

export function safeImage(url: string) {
	try {
		const u = new URL(url);
		return (
			u.protocol === "https:" &&
			u.hostname === "images.printify.com" &&
			!u.port &&
			!u.username &&
			!u.password
		);
	} catch {
		return false;
	}
}

export function normalizeCatalog(input: unknown): Product[] {
	const given = z.array(z.unknown()).min(1).max(10000).parse(input);
	// One odd product is left out. When more than one in ten is odd, the whole answer is suspect.
	const rows = given.flatMap((row) => {
		const { data } = Blueprint.safeParse(row);
		return data?.images.every(safeImage) ? [data] : [];
	});
	const skipped = given.length - rows.length;
	if (skipped > given.length / 10) throw new Error("Too many odd products");
	if (skipped) console.warn(`Catalog: left out ${skipped} of ${given.length} products`);
	if (new Set(rows.map((r) => r.id)).size !== rows.length) throw new Error("Duplicate blueprint");
	const groups = new Map<string, Product>();
	for (const row of rows.sort((a, b) => a.id - b.id)) {
		const [key, name, kind] = classify(row.title, row.id);
		const group = groups.get(key) ?? {
			key,
			name,
			kind,
			blueprintIds: [],
			search: "",
			image: row.images[0] ?? null,
			available: true,
		};
		group.blueprintIds.push(row.id);
		group.search += ` ${row.title} ${row.brand}`;
		groups.set(key, group);
	}
	return [...groups.values()].sort(
		(a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name),
	);
}

export async function catalogOf(db: D1Database): Promise<Product[]> {
	const json = await db
		.prepare("SELECT products FROM catalog WHERE id = 1")
		.first<string>("products");
	return json ? JSON.parse(json) : [];
}

export async function replaceCatalog(db: D1Database, input: unknown) {
	const products = normalizeCatalog(input);
	const previous = await catalogOf(db);
	const keys = new Set(products.map((p) => p.key));
	const retired = previous
		.filter((p) => !keys.has(p.key))
		.map((p) => ({ ...p, available: false, blueprintIds: [] }));
	await db
		.prepare(`INSERT INTO catalog(id, refreshed_at, products) VALUES(1, ?, ?)
 ON CONFLICT(id) DO UPDATE SET refreshed_at = excluded.refreshed_at, products = excluded.products`)
		.bind(Date.now(), JSON.stringify([...products, ...retired]))
		.run();
}

/** A bounded GET, independent of feedback delivery. Never log upstream bodies, URLs or credentials. */
export async function refreshCatalog(env: Env) {
	if (!env.PRINTIFY_CATALOG_TOKEN) return false;
	try {
		const response = await fetch("https://api.printify.com/v1/catalog/blueprints.json", {
			headers: {
				Authorization: `Bearer ${env.PRINTIFY_CATALOG_TOKEN}`,
				"User-Agent": "TWO-Feedback/1.0 (catalog reader)",
			},
			redirect: "manual",
			signal: AbortSignal.timeout(20000),
		});
		if (!response.ok) throw new Error(`Status ${response.status}`);
		const bytes = await boundedBody(response, 12 * 1024 * 1024);
		await replaceCatalog(env.DB, JSON.parse(new TextDecoder().decode(bytes)));
		return true;
	} catch (error) {
		// These two can repeat what Printify sent, so only their name is logged.
		const why =
			error instanceof z.ZodError || error instanceof SyntaxError
				? error.name
				: String(error).slice(0, 200);
		console.error(`Catalog: kept the last good one. ${why}`);
		return false;
	}
}

async function boundedBody(response: Response, max: number) {
	const reader = response.body?.getReader();
	if (!reader) throw new Error("Empty response");
	const chunks: Uint8Array[] = [];
	let size = 0;
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			size += value.length;
			if (size > max) throw new Error("Response too large");
			chunks.push(value);
		}
	} finally {
		await reader.cancel();
	}
	const all = new Uint8Array(size);
	let offset = 0;
	for (const chunk of chunks) {
		all.set(chunk, offset);
		offset += chunk.length;
	}
	return all;
}

/** Raster signatures only; HTML/SVG and redirects are never served, even with a forged MIME type. */
export function rasterType(b: Uint8Array) {
	if (b[0] === 255 && b[1] === 216 && b[2] === 255) return "image/jpeg";
	if ([137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => b[i] === v)) return "image/png";
	if (
		new TextDecoder().decode(b.slice(0, 4)) === "RIFF" &&
		new TextDecoder().decode(b.slice(8, 12)) === "WEBP"
	)
		return "image/webp";
	return null;
}

export async function catalogImage(env: Env, key: string) {
	const product = (await catalogOf(env.DB)).find((p) => p.key === key);
	if (!product?.image || !safeImage(product.image)) return new Response(null, { status: 404 });
	// Printify's originals run to several megabytes. This asks for its 320 pixel copy.
	const small = new URL(product.image);
	small.searchParams.set("s", "320");
	const storage = `catalog-images/${await sha256(small.href)}`;
	let cached = await env.MEDIA.get(storage);
	if (!cached) {
		try {
			const response = await fetch(small.href, {
				redirect: "manual",
				signal: AbortSignal.timeout(10000),
			});
			if (!response.ok) throw new Error("Unavailable");
			const bytes = await boundedBody(response, 3 * 1024 * 1024);
			const contentType = rasterType(bytes);
			if (!contentType) throw new Error("Not a raster image");
			await env.MEDIA.put(storage, bytes, { httpMetadata: { contentType } });
			cached = await env.MEDIA.get(storage);
		} catch {
			return new Response(null, { status: 503 });
		}
	}
	return new Response(cached?.body, {
		headers: {
			"content-type": cached?.httpMetadata?.contentType ?? "image/webp",
			"cache-control": "public, max-age=3600",
			"x-content-type-options": "nosniff",
		},
	});
}

export const publicCatalog = (products: Product[]) =>
	products.map(({ image, ...p }) => ({ ...p, image: image ? `/catalog-images/${p.key}` : null }));
export const productName = (key: string, products: Product[]) =>
	products.find((p) => p.key === key)?.name ?? key;
