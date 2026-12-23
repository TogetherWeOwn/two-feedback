// Draws a picture only when something changed, so a model that stands still costs no battery.
import { NeutralToneMapping, WebGLRenderer } from "three";

/** More pixels than this cost battery, and nobody sees them. */
const sharpest = () => Math.min(devicePixelRatio, 2);
const COARSEST = 0.75;
/** Thousandths of a second. When pictures take longer, a movement stutters. */
const SLOW = 36;

export function openRenderer(canvas) {
	try {
		const renderer = new WebGLRenderer({ canvas, antialias: true });
		const { dispose } = renderer;
		// Giving the graphics up on purpose returns all their memory at once.
		renderer.dispose = () => {
			dispose.call(renderer);
			renderer.forceContextLoss();
		};
		renderer.toneMapping = NeutralToneMapping;
		renderer.shadowMap.enabled = true;
		// Shadows are drawn again only when the model or the light moves.
		renderer.shadowMap.autoUpdate = false;
		return renderer;
	} catch (cause) {
		throw Object.assign(new Error("There is no WebGL", { cause }), {
			advice:
				"3D doesn't work in this browser right now. Close other tabs, or use another browser.",
		});
	}
}

/**
 * `step` moves everything and says whether more has to move. `paint` draws it. `onShape` hears when
 * the picture gets another size.
 */
export function makeLoop(renderer, view, { step, paint, onShape }) {
	let asked = 0;
	let before = 0;
	let rest = 0;
	/** Pixels drawn for each point while something moves. It goes down on a slow device. */
	let ratio = sharpest();
	let slow = 0;

	function useRatio(wanted) {
		if (renderer.getPixelRatio() !== wanted) renderer.setPixelRatio(wanted);
	}

	function watchPace(took) {
		slow = Math.max(slow + (took > SLOW ? 1 : -1), 0);
		if (slow < 6) return;
		slow = 0;
		ratio = Math.max(ratio * 0.8, COARSEST);
	}

	function next(time) {
		asked = 0;
		clearTimeout(rest);
		const took = before ? time - before : 16;
		watchPace(took);
		useRatio(ratio);
		// After a break, such as another tab, it goes on from where it was.
		const isMoving = step(Math.min(took, 100));
		paint();
		before = isMoving ? time : 0;
		if (isMoving) ask();
		else if (ratio < sharpest()) rest = setTimeout(sharpen, 160);
	}

	/** Once nothing moves, there is time for a picture with all its pixels. */
	function sharpen() {
		useRatio(sharpest());
		paint();
	}

	function ask() {
		asked ||= requestAnimationFrame(next);
	}

	function reshape() {
		const { clientWidth: width, clientHeight: height } = view;
		if (width === 0 || height === 0) return;
		renderer.setSize(width, height, false);
		onShape(width / height);
		step(0);
		paint();
	}

	const sizes = new ResizeObserver(reshape);
	return {
		ask,
		start() {
			useRatio(ratio);
			reshape();
			sizes.observe(view);
		},
		dispose() {
			sizes.disconnect();
			cancelAnimationFrame(asked);
			clearTimeout(rest);
		},
	};
}
