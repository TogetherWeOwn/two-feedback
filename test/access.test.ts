import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openWorld, question, tokens } from "./world.ts";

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

	it("ignores a form sent from another website", async () => {
		const world = openWorld();
		const response = await world.send(
			new Request(new URL("/settings", env.ADMIN_URL), {
				method: "POST",
				headers: {
					"cf-access-jwt-assertion": tokens.good,
					origin: "https://evil.test",
				},
				body: new URLSearchParams({ emails: "on" }),
			}),
		);
		expect(response.status).toBe(403);
	});

	it("shows what a guest wrote as text", async () => {
		const world = openWorld();
		await world.publish("round-1", [question("fish")]);
		await world.show("round-1", "public");
		await world.openDevice().submit("merch/round-1", { note: "<script>alert(1)</script>" });
		const page = await (await world.dash("/")).text();
		expect(page).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
	});
});

describe("files", () => {
	it("sends a film in parts, which phones need", async () => {
		const world = openWorld();
		await world.publish("round-1", [question("fish")]);
		await world.show("round-1", "public");
		const device = world.openDevice();
		const part = (range: string) =>
			device.go("/merch/round-1/img/fish.webp", { headers: { range } });
		const whole = "round-1 img/fish.webp";
		const first = await part("bytes=0-6");
		expect([first.status, await first.text()]).toEqual([206, "round-1"]);
		expect(first.headers.get("content-range")).toBe(`bytes 0-6/${whole.length}`);
		const last = await part("bytes=-9");
		expect(await last.text()).toBe("fish.webp");
		const again = await device.go("/merch/round-1/img/fish.webp", {
			headers: { "if-none-match": first.headers.get("etag") ?? "" },
		});
		expect(again.status).toBe(304);
	});

	it("keeps search engines and other websites out", async () => {
		const response = await openWorld().openDevice().go("/");
		expect(response.headers.get("x-robots-tag")).toContain("noindex");
		expect(response.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
	});
});
