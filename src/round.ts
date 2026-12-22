import { z } from "zod";

export const CONTENT_TYPES: Record<string, string> = {
	html: "text/html; charset=utf-8",
	css: "text/css; charset=utf-8",
	js: "text/javascript; charset=utf-8",
	svg: "image/svg+xml",
	webp: "image/webp",
	avif: "image/avif",
	png: "image/png",
	jpg: "image/jpeg",
	gif: "image/gif",
	woff2: "font/woff2",
	mp4: "video/mp4",
	webm: "video/webm",
	mp3: "audio/mpeg",
	m4a: "audio/mp4",
};

export const contentType = (path: string) => CONTENT_TYPES[path.slice(path.lastIndexOf(".") + 1)];

export const Slug = z
	.string()
	.max(60)
	.regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);

export const FilePath = z
	.string()
	.max(200)
	.regex(/^[A-Za-z0-9_-][A-Za-z0-9._-]*(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*$/)
	.refine((path) => contentType(path) !== undefined, "Unknown kind of file");

export const Media = z.strictObject({
	src: FilePath,
	alt: z.string().min(1).max(240),
	poster: FilePath.optional(),
});

export const Option = z.strictObject({
	value: Slug,
	label: z.string().min(1).max(40),
	tone: z.enum(["good", "more", "bad"]),
});

export const Question = z
	.strictObject({
		id: Slug,
		label: z.string().min(1).max(80),
		image: FilePath.optional(),
		media: z.array(Media).max(8).default([]),
		options: z.array(Option).min(2).max(5),
		picks: z.array(z.string().min(1).max(60)).max(40).default([]),
		revises: z
			.string()
			.regex(/^[a-z0-9-]+\/[a-z0-9-]+$/)
			.optional(),
		changed: z.string().min(1).max(240).optional(),
		why: z.string().min(1).max(240).optional(),
	})
	.refine(
		(q) => Boolean(q.revises) === Boolean(q.changed && q.why),
		"A new version needs revises, changed and why together",
	);

const unique = (values: string[]) => new Set(values).size === values.length;

export const Round = z
	.strictObject({
		type: Slug,
		slug: Slug,
		title: z.string().min(1).max(80),
		description: z.string().min(1).max(240),
		cover: FilePath,
		made: z.iso.date(),
		questions: z.array(Question).min(1).max(200),
	})
	.refine((r) => unique(r.questions.map((q) => q.id)), "Two questions share an id")
	.refine(
		(r) => unique(r.questions.flatMap((q) => q.revises ?? [])),
		"Two questions replace the same version",
	)
	.refine(
		(r) => r.questions.every((q) => !q.revises?.startsWith(`${r.slug}/`)),
		"A new version replaces one from an earlier round",
	);

export type Round = z.infer<typeof Round>;
export type Option = z.infer<typeof Option>;
export type Media = z.infer<typeof Media>;

export const RoundType = z.strictObject({
	title: z.string().min(1).max(60),
	description: z.string().min(1).max(240),
});

export function filesNamedBy(round: Round) {
	const named = [round.cover, "index.html"];
	for (const question of round.questions) {
		if (question.image) named.push(question.image);
		for (const item of question.media) {
			named.push(item.src);
			if (item.poster) named.push(item.poster);
		}
	}
	return [...new Set(named)];
}

export function pageProblems(round: Round, html: string) {
	const problems: string[] = [];
	const marks = [...html.matchAll(/\sdata-q="([^"]*)"/g)].map((m) => m[1]);
	const ids = round.questions.map((q) => q.id);
	for (const id of ids) {
		const count = marks.filter((mark) => mark === id).length;
		if (count !== 1) problems.push(`${id} is on the page ${count} times`);
	}
	for (const mark of marks) {
		if (!ids.includes(mark ?? "")) problems.push(`${mark} is not in round.json`);
	}
	if (!html.includes('<script type="module" src="/feedback.js"></script>')) {
		problems.push("The page does not load /feedback.js");
	}
	return problems;
}
