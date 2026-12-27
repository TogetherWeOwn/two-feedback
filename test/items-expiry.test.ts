import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

it("removes expired answers without sending them when the first storage read fails", async () => {
	vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
	const key = "feedback/merch";
	const draft = {
		savedAt: Date.now() - 8 * 24 * 60 * 60 * 1000,
		answers: { "fish/v1": { value: "love", note: "private draft" } },
	};
	const entries: Record<string, string> = { [key]: JSON.stringify(draft) };
	let failOnce = true;
	vi.stubGlobal(
		"localStorage",
		Object.assign(entries, {
			getItem(name: string) {
				if (name === key && failOnce) {
					failOnce = false;
					throw new DOMException("Temporary storage read failure", "UnknownError");
				}
				return entries[name] ?? null;
			},
			removeItem(name: string) {
				delete entries[name];
			},
		}),
	);

	const element = () => ({
		append() {},
		replaceChildren() {},
		setAttribute() {},
		addEventListener() {},
		classList: { toggle() {} },
	});
	vi.stubGlobal("document", {
		body: element(),
		querySelector: () => ({ ...element(), dataset: { type: "merch", title: "Merch" } }),
		createElement: element,
	});
	vi.stubGlobal("location", new URL("https://two.gg/merch"));
	vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {} }));
	vi.stubGlobal("addEventListener", () => {});
	const version = { ref: "fish/v1", media: [], options: [{ value: "love", label: "Love" }] };
	const page = {
		items: [{ id: "fish", title: "Fish", versions: [version] }],
		mine: {},
		isReady: true,
		reasons: [],
	};
	const posts: string[] = [];
	vi.stubGlobal("fetch", async (path: string) => {
		if (path === "/api/items/merch") return Response.json(page);
		posts.push(path);
		return Response.json({});
	});

	// @ts-expect-error The browser's files have no types.
	await import("../public/items.js");
	await vi.runOnlyPendingTimersAsync();
	expect(posts).toEqual([]);
	expect(localStorage.getItem(key)).toBeNull();
});
