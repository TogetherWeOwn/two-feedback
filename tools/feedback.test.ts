import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const HERE = import.meta.dirname;
const TOOL = join(HERE, "feedback.ts");

/** What the site answers when the tool asks for the results of an item. */
let published: string[] = [];
let asked: string[] = [];
let uploads: unknown[] = [];

const site = createServer((request, response) => {
	void (async () => {
		const [, , command, type, id] = (request.url ?? "").split("/");
		let body = "";
		for await (const chunk of request) body += chunk;
		const answer = (status: number, value: object) =>
			response.writeHead(status).end(JSON.stringify(value));
		if (command === "results") {
			asked.push(`${type}/${id}`);
			if (type === "broken") return answer(500, { error: "Down" });
			const isThere = published.includes(`${type}/${id}`);
			return isThere ? answer(200, { items: [] }) : answer(404, { error: "Nothing there" });
		}
		uploads.push(JSON.parse(body));
		return answer(200, { url: `https://site.test/${type}/${id}`, isHeld: false });
	})().catch((error: unknown) => {
		if (!response.headersSent) response.writeHead(500).end(String(error));
	});
});

let root = "";
let url = "";

beforeAll(async () => {
	await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
	url = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
});

afterAll(() => {
	site.close();
});

beforeEach(async () => {
	published = [];
	asked = [];
	uploads = [];
	root = await mkdtemp(join(tmpdir(), "feedback-"));
	return () => rm(root, { recursive: true });
});

const work = (extra: object = {}, version: object = {}) => ({
	title: "Lamp",
	kind: "Shirt",
	versions: [
		{ id: "v1", made: "2026-12-01", media: [{ src: "v1/1.webp", alt: "A lamp" }], ...version },
	],
	...extra,
});

const made = { source: "lamp.py", rebuild: "python3 lamp.py" };

async function write(address: string, item: object, files: Record<string, string | Buffer> = {}) {
	const type = {
		title: "Merch",
		description: "Shirts and more.",
		position: 1,
		options: [
			{ value: "love", label: "I love it", tone: "good" },
			{ value: "no", label: "Not for me", tone: "bad" },
		],
	};
	const all = {
		"item.json": JSON.stringify(item),
		"../type.json": JSON.stringify(type),
		"v1/1.webp": Buffer.from("RIFF\0\0\0\0WEBP"),
		"lamp.py": "draw()",
		...files,
	};
	for (const [path, content] of Object.entries(all)) {
		const file = join(root, address, path);
		await mkdir(dirname(file), { recursive: true });
		await writeFile(file, content);
	}
}

async function run(command: string, address: string, { hasKey = true, tool = TOOL } = {}) {
	const keyFile = join(root, "key");
	await writeFile(keyFile, "test-key");
	const env = {
		...process.env,
		FEEDBACK_URL: url,
		FEEDBACK_KEY_FILE: hasKey ? keyFile : "",
	};
	return new Promise<{ ok: boolean; said: string }>((resolve) => {
		execFile("node", [tool, command, join(root, address)], { env }, (error, stdout, stderr) =>
			resolve({ ok: !error, said: stdout + stderr }),
		);
	});
}

const check = (address: string, given?: { hasKey: boolean; tool?: string }) =>
	run("check", address, given);

/** The same tool with its own list of items from before the rules. */
async function toolThatKnows(address: string) {
	const tool = join(root, "repo/tools/feedback.ts");
	await mkdir(dirname(tool), { recursive: true });
	await copyFile(TOOL, tool);
	for (const name of ["src", "node_modules"]) {
		await symlink(join(HERE, "..", name), join(root, "repo", name));
	}
	const hash = createHash("sha256").update(address).digest("hex").slice(0, 16);
	await writeFile(join(root, "repo/tools/published.txt"), `0000000000000000\n${hash}\n`);
	return tool;
}

/** A 3D model with one named part, followed by its shapes. */
function model(part: string) {
	const json = Buffer.from(JSON.stringify({ nodes: [{ name: part }] }));
	const header = Buffer.alloc(20);
	header.write("glTF");
	header.writeUInt32LE(json.length, 12);
	header.write("JSON", 16);
	return Buffer.concat([header, json, Buffer.from("\0\0\0\0BIN\0 bell ")]);
}

describe("a new item", () => {
	it("is ready with a source and a rebuild command, and the site isn't asked", async () => {
		await write("merch/lamp", work(made));
		expect(await check("merch/lamp", { hasKey: false })).toMatchObject({ ok: true });
		expect(asked).toEqual([]);
	});

	it.each([
		["no source", { rebuild: made.rebuild }, "source"],
		["no rebuild command", { source: made.source }, "rebuild"],
		["a blank rebuild command", { ...made, rebuild: " " }, "rebuild"],
		["a source that isn't there", { ...made, source: "gone.py" }, "gone.py"],
		["a folder as its source", { ...made, source: "v1" }, "v1"],
		["an empty source", { ...made, source: "empty.py" }, "empty.py"],
	])("is refused with %s", async (_, extra, word) => {
		await write("merch/lamp", work(extra), { "empty.py": "" });
		const { ok, said } = await check("merch/lamp");
		expect(ok).toBe(false);
		expect(said).toContain(word);
	});

	const page = { media: [{ src: "v1/1.html", alt: "A page", poster: "v1/1.webp" }] };
	const shape = { media: [{ src: "v1/1.glb", alt: "A model", poster: "v1/1.webp" }] };
	const bells: [string, string, object, Record<string, string | Buffer>?][] = [
		["title", "merch/lamp", work({ ...made, title: "The Other Bell" })],
		["set", "merch/lamp", work({ ...made, set: "BELLS" })],
		["note for Rick", "merch/lamp", work({ ...made, ownerNote: "Was\nbell" })],
		["description", "merch/lamp", work(made, { about: "It rings the bell's rope." })],
		["name to pick", "merch/lamp", work(made, { picks: ["Bells"] })],
		["address", "merch/the-bell", work(made)],
		["type", "bells/lamp", work(made)],
		["file name", "merch/lamp", work({ ...made, source: "bell_v2.py" }), { "bell_v2.py": "x" }],
		[
			"camelCase name",
			"merch/lamp",
			work({ ...made, source: "oldBell.py" }),
			{ "oldBell.py": "x" },
		],
		["page", "merch/lamp", work(made, page), { "v1/1.html": "<p>A bell rang</p>" }],
		["3D model", "merch/lamp", work(made, shape), { "v1/1.glb": model("Brass bell") }],
		["source", "merch/lamp", work(made), { "lamp.py": "draw('bell')" }],
	];
	it.each(bells)("can't have a stray bell in its %s", async (_, address, item, files) => {
		await write(address, item, files);
		const { ok, said } = await check(address);
		expect(ok).toBe(false);
		expect(said).toMatch(/bell/i);
		await write(address, { ...item, bell: true }, files);
		expect(await check(address)).toMatchObject({ ok: true });
	});

	it("can have words and data that only contain the letters", async () => {
		const picture = `data:image/png;base64,${"A".repeat(80)}+bell+${"A".repeat(80)}`;
		const media = [...page.media, ...shape.media];
		await write(
			"merch/labelloop",
			work({ ...made, title: "Bella, a rebellious doorbell" }, { media }),
			{
				"v1/1.html": `<p>Below</p><img src="${picture}">`,
				"v1/1.glb": model("Belly"),
				"v1/1.webp": Buffer.from("RIFF\0 bell WEBP"),
			},
		);
		expect(await check("merch/labelloop")).toMatchObject({ ok: true });
	});

	it("can have a large file inside its page", async () => {
		await write("merch/lamp", work(made, page), { "v1/1.html": "A".repeat(20_000_000) });
		expect(await check("merch/lamp")).toMatchObject({ ok: true });
	});

	it("needs more than bell: true, and bell: false allows nothing", async () => {
		await write("merch/lamp", work({ bell: true }));
		expect(await check("merch/lamp")).toMatchObject({ ok: false });
		await write("merch/lamp", work({ ...made, title: "Bell", bell: false }));
		expect(await check("merch/lamp")).toMatchObject({ ok: false });
	});
});

describe("an item the site already has", () => {
	it("stays ready without a source, and with a bell", async () => {
		published = ["merch/lamp"];
		await write("merch/lamp", work({ title: "The Other Bell" }));
		expect(await check("merch/lamp")).toMatchObject({ ok: true });
	});

	it("from before the rules stays ready without a key, and the site isn't asked", async () => {
		const given = { hasKey: false, tool: await toolThatKnows("merch/lamp") };
		await write("merch/lamp", work({ title: "The Other Bell" }));
		expect(await check("merch/lamp", given)).toMatchObject({ ok: true });
		await write("merch/lamp", work({ surprise: 1 }));
		expect(await check("merch/lamp", given)).toMatchObject({ ok: false });
		expect(asked).toEqual([]);
	});

	it("doesn't excuse a new item without a key", async () => {
		const given = { hasKey: false, tool: await toolThatKnows("merch/lamp") };
		const broken: [string, object, string][] = [
			["merch/new-lamp", work({ rebuild: made.rebuild }), "source"],
			["merch/new-lamp", work({ source: made.source }), "rebuild"],
			["merch/new-lamp", work({ ...made, title: "Bells" }), "Bells"],
			["art/lamp", work(), "source"],
		];
		for (const [address, item, word] of broken) {
			await write(address, item);
			const { ok, said } = await check(address, given);
			expect(ok).toBe(false);
			expect(said).toContain(word);
		}
	});

	it("still follows the item format", async () => {
		published = ["merch/lamp"];
		await write("merch/lamp", work({ surprise: 1 }));
		expect(await check("merch/lamp")).toMatchObject({ ok: false });
	});

	it("isn't taken for ready when the site can't say", async () => {
		await write("broken/lamp", work());
		expect((await check("broken/lamp")).said).toContain("Can't tell if this item is new: 500");
		expect((await check("broken/lamp", { hasKey: false })).said).toContain("Set FEEDBACK_KEY_FILE");
	});
});

describe("publish", () => {
	it("follows the same rules and keeps our fields off the site", async () => {
		await write("merch/lamp", work());
		expect(await run("publish", "merch/lamp")).toMatchObject({ ok: false });
		expect(uploads).toEqual([]);
		await write("merch/lamp", work({ ...made, bell: true }));
		expect(await run("publish", "merch/lamp")).toMatchObject({ ok: true });
		expect(uploads).toMatchObject([{ item: { title: "Lamp" } }]);
		expect(JSON.stringify(uploads)).not.toMatch(/lamp\.py|"bell"/);
	});

	it("says which versions have a product photo, and publishing again can change it", async () => {
		for (const version of [{}, { productPhoto: true }, { productPhoto: false }]) {
			await write("merch/lamp", work(made, version));
			expect(await run("publish", "merch/lamp")).toMatchObject({ ok: true });
		}
		expect(uploads).toMatchObject(
			[false, true, false].map((productPhoto) => ({ item: { versions: [{ productPhoto }] } })),
		);
	});

	it("refuses a product photo that isn't a picture, or a mark that isn't true or false", async () => {
		const page = { src: "v1/1.html", alt: "A page", poster: "v1/1.webp" };
		const photo = { src: "v1/1.webp", alt: "A lamp" };
		const tryIt = async (version: object) => {
			await write("merch/lamp", work(made, version), { "v1/1.html": "<p>Hi</p>" });
			return (await check("merch/lamp")).ok;
		};
		expect(await tryIt({ productPhoto: true, media: [page, photo] })).toBe(false);
		expect(await tryIt({ productPhoto: "yes" })).toBe(false);
		expect(await tryIt({ productPhoto: true, media: [photo, page] })).toBe(true);
		expect(await tryIt({ media: [page, photo] })).toBe(true);
	});
});
