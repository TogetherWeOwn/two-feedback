import { expect, it } from "vitest";
import { heightInWords } from "../model/words.ts";

it.each([
	[1.8, "1.80 m (5 ft 11 in)"],
	// Never "5 ft 12 in".
	[1.828, "1.83 m (6 ft 0 in)"],
	[0.45, "45 cm (1 ft 6 in)"],
	[0.11499999999999999, "11 cm (4.5 in)"],
	[0.0945, "9.5 cm (3.7 in)"],
	[0.094, "9.4 cm (3.7 in)"],
	[12.5, "12.50 m (41 ft)"],
])("says how tall %d meters is", (meters, words) => {
	expect(heightInWords(meters)).toBe(words);
});
