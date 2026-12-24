import { readFile } from "node:fs/promises";
import { join } from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

const COPY_SCRIPT = join(import.meta.dirname, "../public/copy.js");

async function clickCopy(writeText: (value: string) => Promise<void>) {
	const listeners = new Map<string, () => void>();
	const errors: unknown[][] = [];
	const button = {
		textContent: "Copy",
		addEventListener(event: string, listener: () => void) {
			listeners.set(event, listener);
		},
	};
	const field = { value: "https://feedback.example/in/synthetic" };
	const source = await readFile(COPY_SCRIPT, "utf8");
	vm.runInNewContext(source, {
		console: {
			error(...args: unknown[]) {
				errors.push(args);
			},
		},
		document: {
			querySelector(selector: string) {
				if (selector === "[data-copy]") return field;
				if (selector === "[data-copy-button]") return button;
				return null;
			},
		},
		navigator: { clipboard: { writeText } },
	});
	listeners.get("click")?.();
	await new Promise((resolve) => setTimeout(resolve, 0));
	return { label: button.textContent, errors };
}

describe("public/copy.js", () => {
	it("marks the button copied when clipboard write resolves", async () => {
		const seen: string[] = [];
		const { label, errors } = await clickCopy(async (value) => {
			seen.push(value);
		});
		expect(seen).toEqual(["https://feedback.example/in/synthetic"]);
		expect(label).toBe("Copied");
		expect(errors).toEqual([]);
	});

	it.each([
		{
			caseName: "Error",
			reason: new Error("Clipboard denied"),
			forbidden: ["Clipboard denied", "Error"],
		},
		{
			caseName: "string",
			reason: "synthetic-clipboard-secret-string",
			forbidden: ["synthetic-clipboard-secret-string"],
		},
		{
			caseName: "custom Error.name",
			reason: Object.assign(new Error("denied"), { name: "SyntheticClipboardCustomName" }),
			forbidden: ["SyntheticClipboardCustomName", "denied"],
		},
		{
			caseName: "object with custom name",
			reason: {
				name: "SyntheticClipboardObjectName",
				toString() {
					throw new Error("coerced");
				},
			},
			forbidden: ["SyntheticClipboardObjectName", "coerced"],
		},
		{
			caseName: "object without name and throwing toString",
			reason: {
				toString() {
					throw new Error("coerced");
				},
			},
			forbidden: ["coerced"],
		},
	])(
		"logs a fixed label on clipboard rejection ($caseName) without leaking values or coercing objects",
		async ({ caseName, reason, forbidden }) => {
			const unhandled: unknown[] = [];
			const onRejection = (value: unknown) => {
				unhandled.push(value);
			};
			process.on("unhandledRejection", onRejection);
			try {
				const { label, errors } = await clickCopy(() => Promise.reject(reason));
				expect(label, caseName).toBe("Copy");
				expect(unhandled, caseName).toEqual([]);
				expect(errors, caseName).toEqual([["Clipboard write failed"]]);
				const logged = JSON.stringify(errors);
				for (const secret of forbidden) {
					expect(logged, `${caseName}:${secret}`).not.toContain(secret);
				}
			} finally {
				process.off("unhandledRejection", onRejection);
			}
		},
	);
});
