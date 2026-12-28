import { afterEach, expect, it, vi } from "vitest";
import { item, love, openWorld } from "./world.ts";

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

// Keep the attached controls so reopening a dialog replaces the previous form.
class Control {
	children: Control[] = [];
	textContent = "";
	hidden = false;
	open = false;
	value = "";
	checked = false;
	required = false;
	type = "";
	autocomplete = "";
	role = "";
	classList = { toggle() {} };
	onclick!: () => void;
	submit!: (event: Event) => Promise<void>;

	constructor(readonly tag: string) {}

	append(...children: (Control | string)[]) {
		this.children.push(...children.filter((child) => child instanceof Control));
	}
	replaceChildren(...children: Control[]) {
		this.children = children;
	}
	setAttribute() {}
	addEventListener(name: string, listener: typeof this.submit) {
		if (name === "submit") this.submit = listener;
	}
	showModal() {
		this.open = true;
	}
	close() {
		this.open = false;
	}
	visible(): Control[] {
		if (this.hidden || (this.tag === "dialog" && !this.open)) return [];
		return [this, ...this.children.flatMap((child) => child.visible())];
	}
	find(matches: (control: Control) => boolean) {
		const control = this.visible().find(matches);
		if (!control) throw new Error(`Missing control: ${matches}`);
		return control;
	}
	click(label: string) {
		this.find((c) => c.tag === "button" && c.textContent === label).onclick();
	}
}

type Script = { src: string; onload(): void; onerror(event: Event): void };

async function sendAfterReopening(firstLoad: "load" | "error") {
	const world = openWorld();
	await world.publish("fish", item("Fish"));
	await world.show("public", ["fish"]);
	const guest = world.openDevice();
	const page = await (await guest.go("/merch")).text();
	expect(page).toContain('src="/items.js"');
	const body = new Control("body");
	const root = Object.assign(new Control("div"), { dataset: { type: "merch", title: "Merch" } });
	body.append(root);

	// Route the page through the guest's device and verify only tokens from a rendered widget.
	const outside = fetch;
	vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
		if (url.startsWith("/")) return guest.go(url, init);
		if (url.endsWith("/siteverify")) {
			world.outside.isHuman =
				init?.body instanceof FormData && init.body.get("response") === "verified";
		}
		return outside(url, init);
	});

	const verified = new Set<Control>();
	const turnstile = {
		render: (box: Control) => verified.add(box),
		getResponse: (box: Control) => (verified.has(box) ? "verified" : ""),
	};
	const window: { turnstile?: typeof turnstile } = {};
	let offline = firstLoad === "error";
	const head = {
		append(script: Script) {
			if (!script.src.includes("/turnstile/")) throw new Error(script.src);
			setTimeout(() => {
				if (offline) return script.onerror(new Event("error"));
				window.turnstile = turnstile;
				script.onload();
			}, 0);
		},
	};
	vi.stubGlobal("window", window);
	vi.stubGlobal("document", {
		body,
		head,
		querySelector: (selector: string) => (selector === "#items" ? root : null),
		createElement: (tag: string) => new Control(tag),
	});
	vi.stubGlobal("location", new URL("https://feedback.two.gg/merch"));
	vi.stubGlobal("matchMedia", () => new EventTarget());
	vi.stubGlobal("addEventListener", vi.fn());
	for (const storage of ["localStorage", "sessionStorage"]) {
		const data = new Map<string, string>();
		vi.stubGlobal(storage, { getItem: data.get.bind(data), setItem: data.set.bind(data) });
	}
	vi.resetModules();
	// @ts-expect-error The browser's files have no types.
	await import("../public/items.js");

	body.click("I love it");
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	const scriptError = vi.spyOn(console, "error").mockImplementation(() => {});
	body.click("Send");
	await vi.advanceTimersByTimeAsync(0);
	body.click("Not yet");
	offline = false;
	body.click("Send");
	await vi.advanceTimersByTimeAsync(0);
	scriptError.mockRestore();
	vi.useRealTimers();

	const form = body.find((c) => c.tag === "form");
	form.find((c) => c.autocomplete === "name").value = "Sam";
	form.find((c) => c.autocomplete === "email").value = "sam@example.com";
	form.find((c) => c.type === "checkbox" && c.required).checked = true;
	await form.submit(new Event("submit", { cancelable: true }));
	const dialog = body.find((c) => c.tag === "dialog");
	const alert = dialog.visible().find((c) => c.role === "alert");
	const message = alert?.textContent || dialog.find((c) => c.tag === "h2").textContent;
	return { message, mine: (await guest.items()).mine };
}

const sent = { message: "Thanks, Sam.", mine: { "fish/v1": love } };

it("lets a guest reopen Send and submit feedback after Turnstile loads", async () => {
	expect(await sendAfterReopening("load")).toEqual(sent);
});

it("bug 12da69d6: a guest can send feedback by reopening Send after a temporary Turnstile load failure", async () => {
	expect(await sendAfterReopening("error")).toEqual(sent);
});
