import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import { filesNamedBy, pageProblems, Round, RoundType } from "../src/round.ts";

const HELP = `Usage: node tools/feedback.ts <command>

  check <folder>...             See whether a round is ready to publish
  publish <folder>...           Publish rounds, oldest first
  batches                       List approved feedback that is not done
  batch <id>                    Read one batch
  start <id>                    Say that work on a batch started
  done <id> --summary <text> [--next <type>/<slug>]
  results <type>/<slug>         Read every approved answer to one round

FEEDBACK_KEY_FILE is a file with the key. FEEDBACK_URL is the site, if it is not the live one.`;

const { FEEDBACK_KEY_FILE, FEEDBACK_URL = "https://feedback.two.gg" } = process.env;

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

async function readRound(folder: string) {
	const read = async (path: string) => JSON.parse(await readFile(join(folder, path), "utf8"));
	const round = Round.parse(await read("round.json"));
	const type = RoundType.parse(await read("../type.json"));
	const html = await readFile(join(folder, "index.html"), "utf8");
	const entries = await readdir(folder, {
		recursive: true,
		withFileTypes: true,
	});
	const files = new Map<string, Buffer>();
	for (const entry of entries) {
		if (!entry.isFile()) continue;
		const path = join(entry.parentPath, entry.name).slice(join(folder, "/").length);
		if (path !== "round.json") files.set(path, await readFile(join(folder, path)));
	}
	const problems = pageProblems(round, html);
	for (const path of filesNamedBy(round)) {
		if (!files.has(path)) problems.push(`${path} is missing`);
	}
	if (problems.length > 0) throw new Error(`${folder}\n${problems.join("\n")}`);
	return { round, type, files };
}

const Published = z.union([
	z.object({ url: z.string() }),
	z.object({ missing: z.array(z.string()) }),
]);

async function publish(folder: string) {
	const { round, type, files } = await readRound(folder);
	const byHash = new Map<string, { path: string; bytes: Buffer }>();
	const list = [...files].map(([path, bytes]) => {
		const hash = createHash("sha256").update(bytes).digest("hex");
		byHash.set(hash, { path, bytes });
		return { path, hash };
	});
	const body = JSON.stringify({ type, round, files: list });
	const put = async () => Published.parse(await call("/rounds", { method: "PUT", body }));
	let result = await put();
	if ("missing" in result) {
		const waiting = [...result.missing];
		const upload = async () => {
			for (let hash = waiting.pop(); hash; hash = waiting.pop()) {
				const file = byHash.get(hash);
				if (!file) throw new Error(`The site asked for an unknown file: ${hash}`);
				await call(`/files/${hash}?path=${encodeURIComponent(file.path)}`, {
					method: "PUT",
					body: new Uint8Array(file.bytes),
				});
			}
		};
		await Promise.all(Array.from({ length: 6 }, upload));
		result = await put();
	}
	if ("missing" in result) throw new Error(`${folder}: some files did not arrive`);
	console.log(result.url);
}

const { positionals, values } = parseArgs({
	allowPositionals: true,
	options: { summary: { type: "string" }, next: { type: "string" } },
});
const [command, ...rest] = positionals;
const [first] = rest;
const show = (value: unknown) => console.log(JSON.stringify(value, null, 2));
const progress = (body: object) =>
	call(`/batches/${first}`, { method: "POST", body: JSON.stringify(body) });

if (command === "check" && first) {
	for (const folder of rest) {
		const { round, files } = await readRound(folder);
		console.log(`${folder}: ready, ${round.questions.length} questions, ${files.size} files`);
	}
} else if (command === "publish" && first) {
	for (const folder of rest) await publish(folder);
} else if (command === "batches") {
	show(await call("/batches"));
} else if (command === "batch" && first) {
	show(await call(`/batches/${first}`));
} else if (command === "start" && first) {
	show(await progress({ state: "started" }));
} else if (command === "done" && first && values.summary) {
	show(
		await progress({
			state: "done",
			summary: values.summary,
			next: values.next,
		}),
	);
} else if (command === "results" && first) {
	show(await call(`/results/${first}`));
} else {
	console.log(HELP);
	process.exitCode = 1;
}
