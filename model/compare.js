// Something everyone knows the size of, next to the model: a person, or a coin for a small thing.
import {
	CylinderGeometry,
	DoubleSide,
	Euler,
	Group,
	MathUtils,
	Mesh,
	MeshBasicMaterial,
	MeshStandardMaterial,
	Shape,
	ShapeGeometry,
	SplineCurve,
	TorusGeometry,
	Vector2,
	Vector3,
} from "three";
import { LAYERS } from "./probe.js";

const { smoothstep } = MathUtils;

const PERSON = 1.8;
/** An American quarter. */
const COIN = 0.02426;

/** Half of someone who stands still, from the top of the head down the outside and up the inside. */
const HALF = [
	[0, 1.8],
	[0.05, 1.787],
	[0.082, 1.74],
	[0.086, 1.68],
	[0.07, 1.61],
	[0.052, 1.57],
	[0.056, 1.51],
	[0.12, 1.475],
	[0.195, 1.44],
	[0.232, 1.37],
	[0.25, 1.22],
	[0.272, 1.05],
	[0.288, 0.9],
	[0.294, 0.8],
	[0.272, 0.745],
	[0.248, 0.79],
	[0.24, 0.91],
	[0.216, 1.07],
	[0.187, 1.25],
	[0.172, 1.25],
	[0.158, 1.1],
	[0.172, 0.93],
	[0.176, 0.8],
	[0.16, 0.56],
	[0.144, 0.38],
	[0.112, 0.1],
	[0.146, 0.03],
	[0.13, 0.002],
	[0.05, 0.002],
	[0.044, 0.09],
	[0.05, 0.36],
	[0.034, 0.55],
	[0.014, 0.8],
	[0, 0.84],
];

function outline() {
	const right = HALF.map(([x, y]) => new Vector2(x, y));
	const left = right.slice(1, -1).reverse();
	return new SplineCurve([...right, ...left.map(({ x, y }) => new Vector2(-x, y)), right[0]])
		.getPoints(400)
		.slice(0, -1);
}

function drawPerson(material) {
	const edge = outline();
	const inner = edge.map((point, at) => {
		const along = edge[(at + 1) % edge.length].clone().sub(edge.at(at - 1));
		return new Vector2(along.y, -along.x).setLength(0.011).add(point);
	});
	const line = new Shape(edge);
	line.holes.push(new Shape(inner));
	const fill = material.clone();
	fill.opacity = 0.14;
	return [
		new Mesh(new ShapeGeometry(line), material),
		new Mesh(new ShapeGeometry(new Shape(inner)), fill),
	];
}

function drawCoin() {
	const silver = new MeshStandardMaterial({ color: "#c9ccd1", metalness: 1, roughness: 0.32 });
	const disc = new Mesh(new CylinderGeometry(COIN / 2, COIN / 2, 0.0014, 72), silver);
	disc.rotation.x = Math.PI / 2;
	const rim = new Mesh(new TorusGeometry(COIN / 2 - 0.0007, 0.0007, 12, 72), silver);
	rim.scale.z = 1.25;
	for (const part of [disc, rim]) part.position.y = COIN / 2;
	return [disc, rim];
}

export function makeCompare(scene) {
	const line = new MeshBasicMaterial({ transparent: true, side: DoubleSide, depthWrite: false });
	const person = new Group().add(...drawPerson(line));
	const coin = new Group().add(...drawCoin());
	const things = [person, coin];
	for (const thing of things) {
		thing.traverse((part) => part.layers.set(LAYERS.stage));
		thing.visible = false;
		scene.add(thing);
	}
	const size = new Vector3();
	const middle = new Vector3();
	let ground = 0;
	let isOn = false;
	/** A person says nothing about a thing that fits in a hand. */
	const isCoin = () => Math.max(size.x, size.y, size.z) < 0.35;
	const chosen = () => (isCoin() ? coin : person);
	const measures = () => (isCoin() ? [COIN, COIN] : [0.6, PERSON]);

	function show(isShown = isOn) {
		isOn = isShown;
		for (const thing of things) thing.visible = isOn && thing === chosen();
	}

	/** Always beside the model, on the left of someone who looks from this side. */
	function placeFrom({ around }) {
		const [width] = measures();
		const [across, along] = [Math.abs(Math.cos(around)), Math.abs(Math.sin(around))];
		const away = (across * size.x + along * size.z) / 2 + width * 0.75;
		return new Vector3(
			middle.x - Math.cos(around) * away,
			ground,
			middle.z + Math.sin(around) * away,
		);
	}

	/** From above, a coin lies on the table. A person stands, except for someone right overhead. */
	function turnFrom({ around, up }) {
		const flat = isCoin() ? Math.max(up, 0) : (smoothstep(up, 1, 1.5) * Math.PI) / 2;
		return new Euler(-flat, around, 0, "YXZ");
	}

	return {
		fit(box) {
			box.getSize(size);
			box.getCenter(middle);
			ground = box.min.y;
			show();
		},
		show,
		isCoin,
		color(color) {
			for (const { material } of person.children) material.color.set(color);
		},
		/** Turns it to someone who looks from this side. */
		face(sides) {
			const thing = chosen();
			thing.position.copy(placeFrom(sides));
			thing.rotation.copy(turnFrom(sides));
		},
		/** Its corners, so that the camera can keep it in the picture. */
		corners(sides) {
			if (!isOn) return [];
			const [width, height] = measures();
			const places = [-width / 2, width / 2].flatMap((x) => [
				new Vector3(x, 0, 0),
				new Vector3(x, height, 0),
			]);
			return places.map((at) => at.applyEuler(turnFrom(sides)).add(placeFrom(sides)));
		},
	};
}
