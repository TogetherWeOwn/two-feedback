import { expect, it } from "vitest";
import { hideDetails } from "../src/hide.ts";

it.each([
	["Al", "AL and al, but also Alan's album", "[name] and [name], but also Alan's album"],
	["José Núñez", "josé here. Ask NÚÑEZ!", "[name] here. Ask [name]!"],
	["Zoe\u0308", "Zoë's idea", "[name]'s idea"],
	["Jean-Luc", "Jean likes it, jean-luc too", "[name] likes it, [name]-[name] too"],
	["sam_88", "Sam_88 gives it 88 of 100", "[name]_88 gives it 88 of 100"],
	["A", "A fish and a lamp", "A fish and a lamp"],
	["Link", "See www.example.com", "See [link]"],
	[
		null,
		"Write me@example.com or @me.again on instagram.com/me",
		"Write [email] or [account] on [link]",
	],
	[null, "Call 555-1234, it costs $25.50", "Call [number], it costs $25.50"],
])("hides the details of %s", (name, text, hidden) => {
	expect(hideDetails(text, name)).toBe(hidden);
});
