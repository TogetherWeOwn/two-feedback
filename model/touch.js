// Fingers, the mouse, a trackpad and keys move the camera.

const QUICK_TAP = 350;
const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

/** Listens on the stage, and for keys in the whole window. `probe` finds the spot under a finger. */
export function followHands(stage, dialog, orbit, probe, { signal, onTouch, onReset }) {
	const fingers = new Map();
	/** What the fingers on the stage are doing, from the first one down to the last one up. */
	let gesture = null;
	let lastTap = null;

	const pointOf = ({ clientX, clientY }) => {
		const { left, top } = stage.getBoundingClientRect();
		return { x: clientX - left, y: clientY - top };
	};
	const spotUnder = ({ x, y }) => probe.spotAt(x / stage.clientWidth, y / stage.clientHeight);
	/** Where the fingers are together, and how far apart. */
	function grip() {
		const [a, b = a] = fingers.values();
		return {
			x: (a.x + b.x) / 2,
			y: (a.y + b.y) / 2,
			spread: Math.hypot(a.x - b.x, a.y - b.y),
		};
	}

	/** Two fingers hold the spot between them. One turns, or moves with the right mouse button. */
	function begin(isMove) {
		const isPinch = fingers.size > 1;
		if (isPinch || isMove) {
			orbit.stop();
			gesture.spot = spotUnder(grip()) ?? undefined;
		} else orbit.grab();
		gesture.kind = isPinch ? "pinch" : isMove ? "move" : "turn";
	}

	stage.addEventListener("pointerdown", (event) => {
		if (event.target.closest("button")) return;
		stage.setPointerCapture(event.pointerId);
		fingers.set(event.pointerId, pointOf(event));
		gesture ??= { start: pointOf(event), at: event.timeStamp };
		gesture.isTap = fingers.size === 1 && event.button === 0;
		begin(event.button > 0 || event.shiftKey);
		onTouch();
	});

	stage.addEventListener("pointermove", (event) => {
		if (!fingers.has(event.pointerId)) return;
		if (!gesture.kind) begin(false);
		const before = grip();
		fingers.set(event.pointerId, pointOf(event));
		const now = grip();
		const [across, down] = [now.x - before.x, now.y - before.y];
		const { start } = gesture;
		if (Math.hypot(now.x - start.x, now.y - start.y) > 10) gesture.isTap = false;
		if (gesture.kind === "turn") {
			const step = Math.PI / Math.min(stage.clientWidth, stage.clientHeight);
			orbit.turn(across * step, down * step);
			return;
		}
		orbit.move(across, down, gesture.spot);
		if (before.spread > 0 && now.spread > 0) orbit.zoom(before.spread / now.spread, gesture.spot);
	});

	function tap(event) {
		const point = pointOf(event);
		const isSecond =
			lastTap &&
			event.timeStamp - lastTap.at < QUICK_TAP &&
			Math.hypot(point.x - lastTap.x, point.y - lastTap.y) < 30;
		lastTap = isSecond ? null : { ...point, at: event.timeStamp };
		if (!isSecond) return;
		const spot = spotUnder(point);
		if (spot) orbit.lookAt(spot);
		else orbit.showAll();
	}

	function lift(event) {
		if (!fingers.delete(event.pointerId)) return;
		if (fingers.size > 0) {
			// The other finger often lifts right after. Until it moves, the picture catches up in peace.
			gesture.kind = null;
			return;
		}
		const { isTap, at } = gesture;
		gesture = null;
		if (isTap && event.type === "pointerup" && event.timeStamp - at < 500) tap(event);
	}
	stage.addEventListener("pointerup", lift);
	stage.addEventListener("pointercancel", lift);
	stage.addEventListener("contextmenu", (event) => event.preventDefault());

	/** One turn of the wheel is many events, and they all go to the spot where it started. */
	let wheel = null;
	function zoomAt(event, factor) {
		const point = pointOf(event);
		const isSame =
			wheel &&
			event.timeStamp - wheel.at < 400 &&
			Math.hypot(point.x - wheel.x, point.y - wheel.y) < 4;
		if (!isSame) {
			orbit.stop();
			wheel = { ...point, spot: spotUnder(point) ?? probe.spotAt(0.5, 0.5) ?? undefined };
		}
		wheel.at = event.timeStamp;
		orbit.zoom(factor, wheel.spot);
		onTouch();
	}
	stage.addEventListener(
		"wheel",
		(event) => {
			event.preventDefault();
			const lines = event.deltaMode === 1 ? 16 : 1;
			zoomAt(event, Math.exp(event.deltaY * lines * (event.ctrlKey ? 0.01 : 0.0015)));
		},
		{ passive: false },
	);

	// Safari has its own events for a pinch on a trackpad. On a phone it sends them next to the fingers.
	let pinched = 1;
	stage.addEventListener("gesturestart", (event) => {
		event.preventDefault();
		pinched = 1;
	});
	stage.addEventListener("gesturechange", (event) => {
		event.preventDefault();
		if (fingers.size === 0) zoomAt(event, pinched / event.scale);
		pinched = event.scale;
	});

	const zoomBy = (factor) => {
		orbit.stop();
		orbit.zoom(factor, probe.spotAt(0.5, 0.5) ?? undefined, 90);
		onTouch();
	};

	function pressKey(event) {
		if (event.ctrlKey || event.metaKey || event.altKey || event.target.matches("input")) return;
		const { key } = event;
		if (key === "+" || key === "=") zoomBy(1 / 1.35);
		else if (key === "-" || key === "_") zoomBy(1.35);
		else if (key === "0") onReset();
		else if (ARROWS[key]) {
			event.preventDefault();
			const [x, y] = ARROWS[key];
			if (event.shiftKey) {
				orbit.stop();
				orbit.move(-x * 60, -y * 60);
			} else {
				if (!event.repeat) orbit.grab();
				orbit.turn(x * 0.16, y * 0.16);
			}
			onTouch();
		}
	}
	// The window stays when someone tries again with a new picture.
	dialog.addEventListener("keydown", pressKey, { signal });

	return { zoomBy, isBusy: () => fingers.size > 0 };
}
