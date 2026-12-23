import { make } from "./viewer.js";

// Our editorial starting points, not a Printify popularity ranking.
const POPULAR = ["t-shirt", "hoodie", "beanie", "headband", "mug", "tote", "sticker", "phone-case"];

export function productPicker(item, products, read, change) {
	let all = false;
	const list = make("div", { className: "product-groups" });
	const selected = make("div", { className: "picks", ariaLabel: "Selected products" });
	const status = make("small", { role: "status" });
	const search = make("input", {
		type: "search",
		placeholder: "Search products",
		ariaLabel: "Search products",
		oninput: draw,
	});
	const toggle = make("button", {
		type: "button",
		className: "quiet",
		textContent: "Show all",
		onclick: () => {
			all = !all;
			draw();
		},
	});
	const clear = make("button", {
		type: "button",
		className: "quiet",
		textContent: "Clear selections",
		onclick: () => {
			change([]);
			draw();
		},
	});
	const available = [
		...new Set(item.versions.filter((v) => v.isCurrent).map((v) => v.productKind)),
	];
	const element = make(
		"section",
		{ className: "product-picker stack", ariaLabel: "Product interest" },
		make("h3", { textContent: "What would you want this on?" }),
		make("p", { textContent: "Pick as many as you like. Optional." }),
		make("small", { textContent: `Already shown: ${available.join(", ")}` }),
		selected,
		make("div", { className: "product-controls" }, search, toggle),
		status,
		list,
		clear,
	);
	function draw() {
		const picks = read();
		const query = search.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
		toggle.textContent = all ? "Popular" : "Show all";
		toggle.setAttribute("aria-expanded", String(all));
		const matches = products.filter(
			(p) =>
				p.available &&
				(query.length
					? query.every((w) => `${p.name} ${p.search}`.toLowerCase().includes(w))
					: all || POPULAR.includes(p.key)),
		);
		if (!all && !query.length)
			matches.sort((a, b) => POPULAR.indexOf(a.key) - POPULAR.indexOf(b.key));
		status.textContent = products.length
			? query.length
				? `${matches.length} matching products`
				: all
					? "All products, grouped by kind"
					: "Popular picks"
			: "Product choices aren't ready yet. You can still answer the design.";
		selected.replaceChildren(
			...picks.map((key) => {
				const product = products.find((p) => p.key === key);
				return make("button", {
					type: "button",
					className: "quiet",
					textContent: `${product?.name ?? key}${product?.available ? "" : " · No longer offered"} ×`,
					ariaLabel: `Remove ${product?.name ?? key}`,
					onclick: () => {
						change(read().filter((k) => k !== key));
						draw();
					},
				});
			}),
		);
		clear.hidden = !picks.length;
		const groups =
			all || query.length ? Map.groupBy(matches, (p) => p.kind) : new Map([["", matches]]);
		list.replaceChildren(
			...[...groups].map(([kind, group]) =>
				make(
					"div",
					{ className: "stack" },
					kind && make("h4", { textContent: kind }),
					make(
						"div",
						{ className: "product-grid" },
						group.map((p) =>
							make(
								"button",
								{
									type: "button",
									className: "product-option quiet",
									data: { "aria-pressed": String(picks.includes(p.key)) },
									onclick: () => {
										const old = read();
										change(old.includes(p.key) ? old.filter((k) => k !== p.key) : [...old, p.key]);
										draw();
									},
								},
								p.image &&
									make("img", { src: p.image, alt: "", loading: "lazy", decoding: "async" }),
								make("span", { textContent: p.name }),
							),
						),
					),
				),
			),
		);
		if (query.length && !matches.length)
			list.append(make("p", { textContent: "No products match. Try another word." }));
	}
	draw();
	return { element, paint: () => {} };
}
