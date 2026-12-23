// The three kinds of light. Each is a small world around the model that shows up in shiny things,
// and one lamp that throws a shadow.
import {
	BackSide,
	Color,
	DirectionalLight,
	Float32BufferAttribute,
	MathUtils,
	Mesh,
	MeshBasicMaterial,
	PlaneGeometry,
	PMREMGenerator,
	Scene,
	ShadowMaterial,
	SphereGeometry,
	Vector3,
} from "three";
import { LAYERS } from "./probe.js";

/**
 * `sky` is the world's color at the top, in the middle and at the bottom. Each of the `panels` has a
 * place in degrees around and up, a width, a height, a color and how bright it is.
 */
const LIGHTS = {
	studio: {
		sky: ["#c9cbd0", "#aeadb0", "#96908b"],
		panels: [
			[0, 38, 8, 6, "#fff6ea", 9],
			[95, 15, 3, 9, "#ffffff", 5],
			[-100, 15, 3, 9, "#eaf1ff", 6],
			[180, 55, 9, 3, "#ffffff", 6],
		],
		world: 0.9,
		lamp: { color: "#fff4e6", power: 1.9, up: 48 },
		shadow: 0.34,
	},
	daylight: {
		sky: ["#5d97dd", "#dbe8f4", "#a09684"],
		panels: [[0, 50, 1.6, 1.6, "#fff1d8", 60]],
		world: 0.85,
		lamp: { color: "#ffe9c9", power: 3.6, up: 50 },
		shadow: 0.42,
	},
	night: {
		sky: ["#33426e", "#4a5680", "#2b2f40"],
		panels: [
			[0, 45, 4, 4, "#b4c8ff", 8],
			[120, 8, 2, 5, "#ff9c4a", 9],
		],
		world: 1,
		lamp: { color: "#b9ccff", power: 1.1, up: 45 },
		shadow: 0.5,
	},
};

const { degToRad } = MathUtils;

const placeOn = (around, up, away) =>
	new Vector3().setFromSphericalCoords(away, degToRad(90 - up), degToRad(around));

function paintWorld({ sky, panels }) {
	const world = new Scene();
	const dome = new SphereGeometry(20, 32, 24);
	const [top, middle, bottom] = sky.map((color) => new Color(color));
	const heights = dome.attributes.position;
	const colors = Array.from({ length: heights.count }, (_, at) => {
		const height = heights.getY(at) / 20;
		return middle
			.clone()
			.lerp(height > 0 ? top : bottom, Math.min(Math.abs(height) * 1.6, 1))
			.toArray();
	});
	dome.setAttribute("color", new Float32BufferAttribute(colors.flat(), 3));
	world.add(new Mesh(dome, new MeshBasicMaterial({ vertexColors: true, side: BackSide })));
	for (const [around, up, width, height, color, power] of panels) {
		const glow = new MeshBasicMaterial({ color: new Color(color).multiplyScalar(power) });
		const panel = new Mesh(new PlaneGeometry(width, height), glow);
		panel.position.copy(placeOn(around, up, 12));
		panel.lookAt(0, 0, 0);
		world.add(panel);
	}
	return world;
}

export function makeLight(renderer, scene) {
	const painter = new PMREMGenerator(renderer);
	const worlds = new Map();
	const lamp = new DirectionalLight();
	lamp.castShadow = true;
	lamp.shadow.mapSize.setScalar(2048);
	lamp.shadow.radius = 4;
	const floor = new Mesh(new PlaneGeometry(1, 1), new ShadowMaterial());
	floor.rotation.x = -Math.PI / 2;
	floor.receiveShadow = true;
	floor.layers.set(LAYERS.stage);
	scene.add(lamp, lamp.target, floor);
	let kind = LIGHTS.studio;
	let around = 0;
	let radius = 1;

	function point() {
		lamp.position.copy(placeOn(around, kind.lamp.up, radius * 3)).add(lamp.target.position);
		scene.environmentRotation.y = degToRad(around);
		renderer.shadowMap.needsUpdate = true;
	}

	return {
		choose(name) {
			kind = LIGHTS[name];
			if (!worlds.has(name)) {
				worlds.set(name, painter.fromScene(paintWorld(kind), 0.015));
			}
			scene.environment = worlds.get(name).texture;
			scene.environmentIntensity = kind.world;
			lamp.color.set(kind.lamp.color);
			lamp.intensity = kind.lamp.power;
			floor.material.opacity = kind.shadow;
			point();
		},
		/** Moves the light around the model, in degrees from the front. */
		turn(to) {
			around = to;
			point();
		},
		/** Shadows are as sharp as the model's size allows. */
		fit(box) {
			box.getCenter(lamp.target.position);
			radius = box.getSize(new Vector3()).length() / 2;
			const { camera } = lamp.shadow;
			Object.assign(camera, { left: -radius, right: radius, top: radius, bottom: -radius });
			Object.assign(camera, { near: radius, far: radius * 6 });
			camera.updateProjectionMatrix();
			lamp.shadow.normalBias = radius * 0.0025;
			lamp.target.updateMatrixWorld();
			floor.position.copy(lamp.target.position).setY(box.min.y - radius * 0.001);
			floor.scale.setScalar(radius * 8);
			point();
		},
	};
}
