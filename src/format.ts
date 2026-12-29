import { z } from "zod";

export const CONTENT_TYPES: Record<string, string> = {
	html: "text/html; charset=utf-8",
	svg: "image/svg+xml",
	webp: "image/webp",
	avif: "image/avif",
	png: "image/png",
	jpg: "image/jpeg",
	gif: "image/gif",
	mp4: "video/mp4",
	webm: "video/webm",
	mp3: "audio/mpeg",
	m4a: "audio/mp4",
	glb: "model/gltf-binary",
};

const ending = (path: string) => path.slice(path.lastIndexOf(".") + 1);

export const contentType = (path: string) => CONTENT_TYPES[ending(path)];

/** How a page shows a file: a picture, a film, a sound, a 3D model, or a small page to play with. */
export function kindOf(path: string) {
	const type = contentType(path) ?? "";
	if (type.startsWith("video/")) return "film";
	if (type.startsWith("audio/")) return "sound";
	if (type.startsWith("model/")) return "model";
	return type.startsWith("text/html") ? "page" : "picture";
}

export const Slug = z
	.string()
	.max(60)
	.regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);

export const FilePath = z
	.string()
	.max(200)
	.regex(/^[A-Za-z0-9_-][A-Za-z0-9._-]*(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*$/)
	.refine((path) => contentType(path) !== undefined, "Unknown kind of file");

const isPicture = (path: string) => kindOf(path) === "picture";

export const Media = z
	.strictObject({
		src: FilePath,
		alt: z.string().min(1).max(240),
		full: FilePath.refine(isPicture, "The full size is a picture").optional(),
		poster: FilePath.refine(isPicture, "A poster is a picture").optional(),
	})
	.refine((m) => isPicture(m.src) || kindOf(m.src) === "sound" || m.poster, "Add a poster")
	.refine((m) => !m.full || isPicture(m.src), "Only a picture has a full size");

export const Option = z.strictObject({
	value: Slug,
	label: z.string().min(1).max(40),
	tone: z.enum(["good", "more", "bad"]),
});

const unique = (values: string[]) => new Set(values).size === values.length;

const Options = z
	.array(Option)
	.min(2)
	.max(5)
	.refine((options) => unique(options.map((o) => o.value)), "Two answers share a value");

const ProductKind = z.string().trim().min(1).max(40);

export const Version = z.strictObject({
	id: Slug,
	productKind: ProductKind.optional(),
	made: z.iso.date(),
	about: z.string().max(600).default(""),
	details: z.string().max(240).default(""),
	media: z.array(Media).min(1).max(24),
	/** Whoever publishes it says the first picture is a real Printify product photo. */
	productPhoto: z.boolean().default(false),
	options: Options.optional(),
	picks: z.array(z.string().min(1).max(60)).max(40).default([]),
	picksLabel: z.string().min(1).max(60).default("Tap your favorites"),
	changed: z.string().min(1).max(240).optional(),
	why: z.string().min(1).max(240).optional(),
});

/** One creative work, with its versions from oldest to newest. */
export const Item = z
	.strictObject({
		title: z.string().min(1).max(80),
		kind: ProductKind,
		set: z.string().min(1).max(60).optional(),
		isOnSale: z.boolean().default(false),
		ownerNote: z.string().max(1000).default(""),
		versions: z.array(Version).min(1).max(20),
	})
	.refine((item) => unique(item.versions.map((v) => v.id)), "Two versions share an id")
	.refine(
		(item) => item.versions.every((v) => !v.productPhoto || isPicture(v.media[0]?.src ?? "")),
		"A version with productPhoto starts with a picture, the product photo",
	)
	.refine(
		(item) =>
			item.versions.every((v, at) => {
				const previous = item.versions
					.slice(0, at)
					.some((old) => (old.productKind ?? item.kind) === (v.productKind ?? item.kind));
				return previous ? Boolean(v.changed && v.why) : at > 0 || !(v.changed || v.why);
			}),
		"Every revision of a product says what changed and why, and the first version doesn't",
	);

export const ItemType = z.strictObject({
	title: z.string().min(1).max(60),
	description: z.string().min(1).max(240),
	position: z.int().min(0).max(100),
	options: Options,
});

export type Item = z.infer<typeof Item>;
export type ItemType = z.infer<typeof ItemType>;
export type Option = z.infer<typeof Option>;
export type Media = z.infer<typeof Media>;

export const filesNamedBy = (item: Item) => [
	...new Set(
		item.versions.flatMap((version) =>
			version.media.flatMap(({ src, poster, full }) =>
				[src, poster, full].filter((path) => path !== undefined),
			),
		),
	),
];
