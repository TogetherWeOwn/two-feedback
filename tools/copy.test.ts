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

	it("logs clipboard rejection without an unhandled rejection", async () => {
		const unhandled: unknown[] = [];
		const onRejection = (reason: unknown) => {
			unhandled.push(reason);
		};
		process.on("unhandledRejection", onRejection);
		try {
			const { label, errors } = await clickCopy(() =>
				Promise.reject(new Error("Clipboard denied")),
			);
			expect(label).toBe("Copy");
			expect(unhandled).toEqual([]);
			expect(errors).toEqual([["Clipboard write failed", "Error"]]);
		} finally {
			process.off("unhandledRejection", onRejection);
		}
	});
});
