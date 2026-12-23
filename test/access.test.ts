import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { item, love, openWorld, tokens } from "./world.ts";

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("the dashboard", () => {
	it("opens only for Rick, with a token Cloudflare Access made for it", async () => {
		const world = openWorld();
		expect((await world.dash("/")).status).toBe(200);
		for (const kind of ["forged", "otherApp", "someoneElse", "nobody"] as const) {
			expect((await world.dash("/", undefined, tokens[kind])).status, kind).toBe(403);
		}
		const bare = await world.send(new Request(new URL("/people", env.ADMIN_URL)));
		expect(bare.status).toBe(403);
	});

	it("lets Rick go on to the site as themself, which the browser has to allow", async () => {
		const page = await openWorld().dash("/");
		expect(page.headers.get("content-security-policy")).toContain(
			`form-action 'self' ${env.SITE_URL};`,
		);
		const next = await openWorld().dash("/review", {});
		expect(next.headers.get("location")).toMatch(new RegExp(`^${env.SITE_URL}/in/`));
	});

	it("takes Rick from an item to the same item on the site, and nowhere else", async () => {
		const world = openWorld();
		const landsOn = async (to: string) => {
			const link = (await world.dash("/review", { to })).headers.get("location") ?? "";
			return (await world.openDevice().open(link)).headers.get("location");
		};
		expect(await landsOn("/merch/fish")).toBe("/merch/fish");
		expect(await landsOn("//elsewhere.example")).toBe("/");
		expect(await landsOn("https://elsewhere.example")).toBe("/");
	});

	it("has every file of every version of an item, to play and to zoom into", async () => {
		const world = openWorld();
		const work = item("Fish", 2);
		const [first, second] = work.versions;
		if (first) first.media = [{ src: "v1/1.webp", alt: "A fish", full: "v1/1-full.webp" }];
		if (second) {
			second.media = [
				{ src: "v2/film.mp4", alt: "A fish swims", poster: "v2/1.webp" },
				{ src: "v2/game.html", alt: "Be the fish", poster: "v2/1.webp" },
			];
		}
		await world.publish("fish", work);
		const versions = await world.filesOn("/works/merch/fish");
		expect(versions.map((files) => files.map(({ kind }) => kind))).toEqual([
			["film", "page"],
			["picture"],
		]);
		for (const { src, poster, full } of versions.flat()) {
			for (const address of [src, poster, full].filter((path) => path !== null)) {
				expect((await world.dash(address)).status, address).toBe(200);
			}
		}
		const full = versions[1]?.[0]?.full ?? "";
		expect(await (await world.dash(full)).text()).toBe("fish v1/1-full.webp");
	});

	it("ignores a form sent from another website", async () => {
		const world = openWorld();
		const response = await world.send(
			new Request(new URL("/settings", env.ADMIN_URL), {
				method: "POST",
				headers: { "cf-access-jwt-assertion": tokens.good, origin: "https://evil.test" },
				body: new URLSearchParams({ emails: "on" }),
			}),
		);
		expect(response.status).toBe(403);
	});

	it("shows what a guest wrote as text", async () => {
		const world = openWorld();
		await world.publish("fish", item("Fish"));
		await world.show("public", ["fish"]);
		await world.openDevice().submit({ "fish/v1": { ...love, note: "<script>alert(1)</script>" } });
		const page = await (await world.dash("/")).text();
		expect(page).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
	});

	it("changes who can see the picked items and goes back to the same list", async () => {
		const world = openWorld();
		for (const slug of ["fish", "lamp", "mug"]) await world.publish(slug, item(slug));
		const response = await world.dash("/works/merch/visibility", {
			visibility: "invited",
			item: ["fish", "mug"],
			back: "?kind=Shirt",
		});
		expect(response.headers.get("location")).toBe("/works/merch?kind=Shirt");
		const list = await (await world.dash("/works/merch?who=invited")).text();
		expect(list.match(/name="item"/g)).toHaveLength(2);
		const lost = await world.dash("/works/merch/visibility", {
			visibility: "private",
			item: ["fish"],
			back: "//evil.test",
		});
		expect(new URL(lost.headers.get("location") ?? "", env.ADMIN_URL).origin).toBe(env.ADMIN_URL);
	});
});

describe("files", () => {
	async function openFile(src = "v1/1.webp") {
		const world = openWorld();
		const work = item("Fish");
		const [version] = work.versions;
		if (version) version.media = [{ src, alt: "A fish", poster: "v1/poster.webp" }];
		await world.publish("fish", work);
		await world.show("public", ["fish"]);
		const device = world.openDevice();
		const address = (await device.items()).items[0]?.versions[0]?.media[0]?.src ?? "";
		return { world, device, address };
	}

	it("sends a film in parts, which phones need", async () => {
		const { device, address } = await openFile("v1/film.mp4");
		const part = (range: string) => device.go(address, { headers: { range } });
		const whole = "fish v1/film.mp4";
		const first = await part("bytes=0-3");
		expect([first.status, await first.text()]).toEqual([206, "fish"]);
		expect(first.headers.get("content-type")).toBe("video/mp4");
		expect(first.headers.get("content-range")).toBe(`bytes 0-3/${whole.length}`);
		expect(await (await part("bytes=-8")).text()).toBe("film.mp4");
		const again = await device.go(address, {
			headers: { "if-none-match": first.headers.get("etag") ?? "" },
		});
		expect(again.status).toBe(304);
	});

	it("opens a file only for people who can see its item", async () => {
		const { world, device, address } = await openFile();
		const seen = await device.go(address);
		expect(seen.status).toBe(200);
		expect(seen.headers.get("cache-control")).toBe("private, no-cache");
		const askAgain = { headers: { "if-none-match": seen.headers.get("etag") ?? "" } };
		expect((await device.go(address, askAgain)).status).toBe(304);
		await world.show("private", ["fish"]);
		expect((await device.go(address, askAgain)).status).toBe(404);
		expect((await device.go(address)).status).toBe(404);
		expect((await (await world.openAsRick()).go(address)).status).toBe(200);
		expect((await world.dash(address)).status).toBe(200);
	});

	it("closes the full size of a picture together with the picture", async () => {
		const world = openWorld();
		const work = item("Fish");
		const [version] = work.versions;
		if (version) version.media = [{ src: "v1/1.webp", alt: "A fish", full: "v1/1-full.webp" }];
		await world.publish("fish", work);
		await world.show("public", ["fish"]);
		const device = world.openDevice();
		const full = (await device.items()).items[0]?.versions[0]?.media[0]?.full ?? "";
		expect(await (await device.go(full)).text()).toBe("fish v1/1-full.webp");
		await world.show("private", ["fish"]);
		expect((await device.go(full)).status).toBe(404);
	});

	it("opens a 3D model with its poster, and closes it together with its item", async () => {
		const { world, device, address } = await openFile("v1/model.glb");
		const [file] = (await device.items()).items[0]?.versions[0]?.media ?? [];
		expect(file).toMatchObject({ kind: "model", poster: expect.stringContaining("-poster.webp") });
		const model = await device.go(address);
		expect(await model.text()).toBe("fish v1/model.glb");
		expect(model.headers.get("content-type")).toBe("model/gltf-binary");
		// The viewer shows how much of a large model is here.
		expect(model.headers.get("content-length")).toBe(String("fish v1/model.glb".length));
		await world.show("private", ["fish"]);
		expect((await device.go(address)).status).toBe(404);
		expect((await device.go(file?.poster ?? "")).status).toBe(404);
	});

	it("doesn't take a 3D model without a poster", async () => {
		const world = openWorld();
		const work = item("Fish");
		const [version] = work.versions;
		if (version) version.media = [{ src: "v1/model.glb", alt: "A fish in 3D" }];
		expect((await world.publish("fish", work)).status).toBe(400);
	});

	it("keeps the pages with 3D models as closed as before", async () => {
		const { world, device } = await openFile("v1/model.glb");
		for (const page of [await device.go("/merch/fish"), await world.dash("/works/merch/fish")]) {
			const policy = page.headers.get("content-security-policy");
			expect(policy).toContain("default-src 'self'");
			expect(policy).not.toMatch(/blob:|data:|unsafe-eval|script-src[^;]*unsafe|(img|connect)-src/);
		}
	});

	it("keeps a page people can play with away from our cookies and the network", async () => {
		const { device, address } = await openFile("v1/play.html");
		const policy = (await device.go(address)).headers.get("content-security-policy");
		expect(policy).toContain("default-src 'none'");
		expect(policy).toContain("sandbox allow-scripts");
		expect(policy).not.toContain("allow-same-origin");
	});

	it("keeps search engines and other websites out", async () => {
		const response = await openWorld().openDevice().go("/");
		expect(response.headers.get("x-robots-tag")).toContain("noindex");
		expect(response.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
	});
});
