import { vi } from "vitest";

class TestHistory {
	state: unknown = null;
	length = 1;

	pushState(state: unknown) {
		this.state = state;
		this.length++;
	}

	replaceState(state: unknown) {
		this.state = state;
	}
}

export function stubViewerHistory(path: string) {
	vi.stubGlobal("location", new URL(path, "https://feedback.two.gg"));
	vi.stubGlobal("history", new TestHistory());
}
