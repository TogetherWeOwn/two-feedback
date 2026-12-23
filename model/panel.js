// The buttons beside a model. A group is only there when the model has something for it.
import { MathUtils } from "three";
import { make, quiet } from "/viewer.js";

const RIGHT_ANGLE = Math.PI / 2;
const LEVEL = MathUtils.degToRad(4);
/** On a phone these many groups are always there, and the rest is behind a button. */
const FIRST_GROUPS = 3;

const VIEWS = {
	Front: () => ({ around: 0, up: LEVEL }),
	/** The side that is closer. From there, it goes to the other one. */
	Side: (around) => {
		const across = Math.sin(around);
		const isThere = Math.abs(across) > 0.999;
		return { around: across > 0 !== isThere ? RIGHT_ANGLE : -RIGHT_ANGLE, up: LEVEL };
	},
	Back: () => ({ around: Math.PI, up: LEVEL }),
	Top: () => ({ around: 0, up: RIGHT_ANGLE }),
};

const press = (button, isPressed) => button.setAttribute("aria-pressed", String(isPressed));

/** A button that is on or off. */
export function toggle(label, act) {
	const button = quiet(label, () => {
		const isOn = button.getAttribute("aria-pressed") !== "true";
		press(button, isOn);
		act(isOn);
	});
	press(button, false);
	return button;
}

/** Buttons of which one is chosen. */
export function choices(options, choose, start = 0) {
	const mark = (chosen) => {
		for (const [at, button] of buttons.entries()) press(button, at === chosen);
	};
	const buttons = options.map((label, at) =>
		quiet(label, () => {
			mark(at);
			choose(at);
		}),
	);
	mark(start);
	return { buttons, mark };
}

const group = ({ name, controls }) =>
	make(
		"div",
		{ className: "model-group", role: "group", ariaLabel: name },
		make("span", { textContent: name, ariaHidden: "true" }),
		make("div", { className: "model-choices" }, controls),
	);

export const viewButtons = (show) =>
	Object.entries(VIEWS).map(([name, sides]) => quiet(name, () => show(sides)));

/** `tools` are always there. `groups` have a name and their buttons, the most used ones first. */
export function makePanel(tools, groups) {
	const shown = groups.filter(({ controls }) => controls.length > 0).map(group);
	const more = make("div", { className: "model-more" }, shown.slice(FIRST_GROUPS));
	const open = quiet(
		"More",
		() => {
			const isOpen = more.classList.toggle("open");
			open.setAttribute("aria-expanded", String(isOpen));
			open.textContent = isOpen ? "Less" : "More";
		},
		{ className: "quiet model-opens", ariaExpanded: "false" },
	);
	return make(
		"div",
		{ className: "model-panel" },
		make("div", { className: "model-tools" }, tools, open),
		shown.slice(0, FIRST_GROUPS),
		more,
	);
}
