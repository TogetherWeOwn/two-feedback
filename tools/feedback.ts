import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import { filesNamedBy, Item, ItemType, Slug } from "../src/format.ts";

const HELP = `Usage: node tools/feedback.ts <command>

  check <folder>...             See whether items are ready to publish
  publish <folder>...           Publish items. New ones are private
  batches                       List approved feedback that is not done
  batch <id>                    Read one batch
  start <id>                    Say that work on a batch started
  done <id> --summary <text>    Say what changed
  results <type>[/<item>]       Read every approved answer

A folder is <type>/<item>. FEEDBACK_KEY_FILE is a file with the key.
FEEDBACK_URL is the site, if it is not the live one.`;

const { FEEDBACK_KEY_FILE, FEEDBACK_URL = "https://feedback.two.gg" } = process.env;

const MAX_BYTES = 40 * 1024 * 1024;

async function call(path: string, init: { method?: string; body?: BodyInit } = {}) {
	if (!FEEDBACK_KEY_FILE) throw new Error("Set FEEDBACK_KEY_FILE");
	const key = (await readFile(FEEDBACK_KEY_FILE, "utf8")).trim();
	const response = await fetch(`${FEEDBACK_URL}/agent${path}`, {
		...init,
		headers: { authorization: `Bearer ${key}` },
	});
	const text = await response.text();
	if (!response.ok) throw new Error(`${response.status} ${text}`);
	return JSON.parse(text);
}

async function readItem(given: string) {
	const folder = resolve(given);
	const json = async (path: string) => JSON.parse(await readFile(join(folder, path), "utf8"));
	const problems: string[] = [];
	const item = Item.safeParse(await json("item.json"));
	const type = ItemType.safeParse(await json("../type.json"));
	if (!item.success) problems.push(z.prettifyError(item.error));
	if (!type.success) problems.push(`type.json: ${z.prettifyError(type.error)}`);
	const slugs = { type: basename(dirname(folder)), id: basename(folder) };
	for (const slug of Object.values(slugs)) {
		if (!Slug.safeParse(slug).success) problems.push(`"${slug}" can't be part of an address`);
	}
	const files = new Map<string, { path: string; bytes: Buffer }>();
	const hashes: Record<string, string> = {};
	for (const path of item.success ? filesNamedBy(item.data) : []) {
		const bytes = await readFile(join(folder, path)).catch(() => null);
		if (!bytes) problems.push(`${path} is missing`);
		else if (bytes.length > MAX_BYTES) problems.push(`${path} is larger than 40 MB`);
		else {
			const hash = createHash("sha256").update(bytes).digest("hex");
			hashes[path] = hash;
			files.set(hash, { path, bytes });
		}
	}
	if (!item.success || !type.success || problems.length > 0) {
		throw new Error(`${given}\n  ${problems.join("\n  ")}`);
	}
	return { ...slugs, item: item.data, about: type.data, hashes, files };
}

const Published = z.union([
	z.object({ url: z.string(), isHeld: z.boolean() }),
	z.object({ missing: z.array(z.string()) }),
]);

async function publish(folder: string) {
	const { type, id, item, about, hashes, files } = await readItem(folder);
	const body = JSON.stringify({ about, item, files: hashes });
	const put = async () =>
		Published.parse(await call(`/items/${type}/${id}`, { method: "PUT", body }));
	let result = await put();
	if ("missing" in result) {
		await inParallel(result.missing, 4, async (hash) => {
			const file = files.get(hash);
			if (!file) throw new Error(`The site asked for an unknown file: ${hash}`);
			await call(`/files/${hash}?path=${encodeURIComponent(file.path)}`, {
				method: "PUT",
				body: new Uint8Array(file.bytes),
			});
		});
		result = await put();
	}
	if ("missing" in result) throw new Error(`${folder}: some files did not arrive`);
	return result.isHeld ? `${result.url} (new version waits for Rick)` : result.url;
}

async function inParallel<T>(list: T[], workers: number, work: (one: T) => Promise<void>) {
	const waiting = [...list].reverse();
	const next = async () => {
		for (let one = waiting.pop(); one !== undefined; one = waiting.pop()) await work(one);
	};
	await Promise.all(Array.from({ length: workers }, next));
}

/** Goes on after a problem, so one bad item doesn't hide the others. */
async function forEachFolder(
	folders: string[],
	workers: number,
	work: (f: string) => Promise<void>,
) {
	let failed = 0;
	await inParallel(folders, workers, async (folder) => {
		await work(folder).catch((error: Error) => {
			failed++;
			console.error(error.message);
		});
	});
	console.log(`${folders.length - failed} of ${folders.length} ready`);
	if (failed > 0) process.exitCode = 1;
}

const { positionals, values } = parseArgs({
	allowPositionals: true,
	options: { summary: { type: "string" } },
});
const [command, ...rest] = positionals;
const [first] = rest;
const show = (value: unknown) => console.log(JSON.stringify(value, null, 2));
const progress = (body: object) =>
	call(`/batches/${first}`, { method: "POST", body: JSON.stringify(body) });

if (command === "check" && first) {
	await forEachFolder(rest, 8, async (folder) => {
		await readItem(folder);
	});
} else if (command === "publish" && first) {
	await forEachFolder(rest, 4, async (folder) => console.log(await publish(folder)));
} else if (command === "batches") {
	show(await call("/batches"));
} else if (command === "batch" && first) {
	show(await call(`/batches/${first}`));
} else if (command === "start" && first) {
	show(await progress({ state: "started" }));
} else if (command === "done" && first && values.summary) {
	show(await progress({ state: "done", summary: values.summary }));
} else if (command === "results" && first) {
	show(await call(`/results/${first}`));
} else {
	console.log(HELP);
	process.exitCode = 1;
}
