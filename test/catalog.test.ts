import { expect, it } from "vitest";
import { normalizeCatalog } from "../src/catalog.ts";

// Small regression sample from the Dec 23 2026 public sitemap recording.
// Real IDs and image URLs; titles/brands are slug-derived, not authenticated API data.
const recorded = [
	{
		id: 602,
		title: "Baby Contrast Trim Jersey Bib",
		brand: "Rabbit Skins",
		images: ["https://images.printify.com/api/catalog/66d6f0b01c68fda51206f7b9?s=520"],
		expected: ["baby-bib", "Baby bib", "Baby & kids"],
	},
	{
		id: 625,
		title: "Twist Knot Headband Set",
		brand: "Generic Brand",
		images: ["https://images.printify.com/api/catalog/610a3bee4b044929497674c8?s=520"],
		expected: ["headband", "Headband", "Hats & accessories"],
	},
	{
		id: 667,
		title: "Baby Headband",
		brand: "The Laughing Giraffe",
		images: ["https://images.printify.com/api/catalog/617fad29285c4e24081dec6e?s=520"],
		expected: ["baby-headband", "Baby headband", "Baby & kids"],
	},
	{
		id: 576,
		title: "Baby Beanie Aop",
		brand: "The Laughing Giraffe",
		images: ["https://images.printify.com/api/catalog/66d6e84a4cec23dd2f07e2fa?s=520"],
		expected: ["baby-beanie", "Baby beanie", "Baby & kids"],
	},
	{
		id: 426,
		title: "Watch Band",
		brand: "Generic Brand",
		images: ["https://images.printify.com/api/catalog/66d848bd7d1121aead0d20a2?s=520"],
		expected: ["watch-band", "Watch band", "Tech"],
	},
	{
		id: 743,
		title: "Watch Band For Apple Watch",
		brand: "Generic Brand",
		images: ["https://images.printify.com/api/catalog/66d6d3888904a723a800a992?s=520"],
		expected: ["watch-band", "Watch band", "Tech"],
	},
	{
		id: 562,
		title: "Pet Bandana",
		brand: "Evergreen",
		images: ["https://images.printify.com/api/catalog/66d6e4508fac8115920c1c82?s=520"],
		expected: ["pet-bandana", "Pet bandana", "Pets"],
	},
	{
		id: 563,
		title: "Pet Bandana Collar",
		brand: "Generic Brand",
		images: ["https://images.printify.com/api/catalog/66d6e49cddae87362f0f9446?s=520"],
		expected: ["pet-bandana", "Pet bandana", "Pets"],
	},
	{
		id: 1672,
		title: "Clip On Pet Bandana",
		brand: "Generic Brand",
		images: ["https://images.printify.com/api/catalog/67406abd4311962fb202afe2?s=520"],
		expected: ["pet-bandana", "Pet bandana", "Pets"],
	},
	{
		id: 996,
		title: "Square Poly Canvas Pillow",
		brand: "Generic Brand",
		images: ["https://images.printify.com/api/catalog/66d1c4de5ca4cd29d8056432?s=520"],
		expected: ["pillow", "Pillow", "Home"],
	},
	{
		id: 1001,
		title: "Square Poly Canvas Pillowcase",
		brand: "Generic Brand",
		images: ["https://images.printify.com/api/catalog/66d88db3d2daf58467092d82?s=520"],
		expected: ["pillowcase", "Pillowcase", "Home"],
	},
	{
		id: 1148,
		title: "Canvas Lunch Bag With Strap",
		brand: "Generic Brand",
		images: ["https://images.printify.com/api/catalog/66d5790c39940d2cec0fb773?s=520"],
		expected: ["lunch-bag", "Lunch bag", "Bags"],
	},
	{
		id: 31,
		title: "Infant Long Sleeve Bodysuit",
		brand: "Rabbit Skins",
		images: ["https://images.printify.com/api/catalog/66e01913cd246da79c0ae4b2?s=520"],
		expected: ["bodysuit", "Baby bodysuit", "Baby & kids"],
	},
	{
		id: 923,
		title: "Long Sleeve Kimono Robe Aop",
		brand: "Generic Brand",
		images: ["https://images.printify.com/api/catalog/66e0331fb38ee0041005e3b2?s=520"],
		expected: ["robe", "Robe", "Clothing"],
	},
	{
		id: 385,
		title: "Knit Beanie",
		brand: "Generic Brand",
		images: ["https://images.printify.com/api/catalog/5d088c5fd155b40011126cf5?s=520"],
		expected: ["beanie", "Beanie", "Hats & accessories"],
	},
	{
		id: 41,
		title: "Unisex Jersey Long Sleeve Tee",
		brand: "Bellacanvas",
		images: ["https://images.printify.com/api/catalog/66c35115e5b9da9fe7028922?s=520"],
		expected: ["long-sleeve", "Long sleeve shirt", "Clothing"],
	},
	{
		id: 555,
		title: "Stretched Canvas",
		brand: "Generic Brand",
		images: ["https://images.printify.com/api/catalog/66d6e335b2fd5de7ea066735?s=520"],
		expected: ["canvas", "Canvas print", "Home"],
	},
	{
		id: 5,
		title: "Unisex Cotton Crew Tee",
		brand: "Next Level",
		images: ["https://images.printify.com/api/catalog/66c32f6ebb0d2981ff0aa7f3?s=520"],
		expected: ["t-shirt", "T-shirt", "Clothing"],
	},
	{
		id: 66,
		title: "Unisex Heavy Blend Full Zip Hooded Sweatshirt",
		brand: "Gildan",
		images: ["https://images.printify.com/api/catalog/66fcec9188b304773601e0b2?s=520"],
		expected: ["hoodie", "Hoodie", "Clothing"],
	},
	{
		id: 68,
		title: "Mug 11Oz",
		brand: "Generic Brand",
		images: ["https://images.printify.com/api/catalog/66c42e5361b2691da8085442?s=520"],
		expected: ["mug", "Mug", "Drinkware"],
	},
	{
		id: 393,
		title: "Shopping Tote",
		brand: "Generic Brand",
		images: ["https://images.printify.com/api/catalog/64ff30159c536fe53f0821f3?s=520"],
		expected: ["tote", "Tote bag", "Bags"],
	},
	{
		id: 384,
		title: "Square Stickers",
		brand: "Generic Brand",
		images: ["https://images.printify.com/api/catalog/66c5e1e46b5dc7c71c0c9672?s=520"],
		expected: ["sticker", "Sticker", "Stationery"],
	},
	{
		id: 268,
		title: "Slim Phone Cases",
		brand: "Generic Brand",
		images: ["https://images.printify.com/api/catalog/66fcfda76bf448ffd703a472?s=520"],
		expected: ["phone-case", "Phone case", "Tech"],
	},
	{
		id: 98,
		title: "Wall Decals",
		brand: "Generic Brand",
		images: ["https://images.printify.com/api/catalog/66c442220fb195e72d035b02?s=520"],
		expected: ["wall-decal", "Wall decal", "Home"],
	},
	{
		id: 408,
		title: "Hooded Blanket",
		brand: "Generic Brand",
		images: ["https://images.printify.com/api/catalog/66d8339b2c7a67baf9079232?s=520"],
		expected: ["blanket", "Blanket", "Home"],
	},
	{
		id: 1228,
		title: "Pet Hoodie",
		brand: "Generic Brand",
		images: ["https://images.printify.com/api/catalog/66d06269413c6da9ee058232?s=520"],
		expected: ["pet-hoodie", "Pet hoodie", "Pets"],
	},
	{
		id: 898,
		title: "Plush Toy With T Shirt",
		brand: "Plushland",
		images: ["https://images.printify.com/api/catalog/66d89cd366ff46a28c00e4f3?s=520"],
		expected: ["plush-toy", "Plush toy", "Toys"],
	},
	{
		id: 879,
		title: "Long Sleeve Crewneck Tee",
		brand: "Lane Seven",
		images: ["https://images.printify.com/api/catalog/673f38efb6b611d9af0dccc2?s=520"],
		expected: ["long-sleeve", "Long sleeve shirt", "Clothing"],
	},
	{
		id: 1700,
		title: "Mens Crewneck Long Sleeve Sweatshirt Aop",
		brand: "Generic Brand",
		images: ["https://images.printify.com/api/catalog/6777980ae54838b7360a9632?s=520"],
		expected: ["sweatshirt", "Sweatshirt", "Clothing"],
	},
	{
		id: 1580,
		title: "Womens Baby Tee",
		brand: "Generic Brand",
		images: ["https://images.printify.com/api/catalog/66a9dce38345146c080b4032?s=520"],
		expected: ["t-shirt", "T-shirt", "Clothing"],
	},
	{
		id: 603,
		title: "Toddler Pullover Fleece Hoodie",
		brand: "Rabbit Skins",
		images: ["https://images.printify.com/api/catalog/66d6f1436c09f2d56b024075?s=520"],
		expected: ["kids-hoodie", "Kids' hoodie", "Baby & kids"],
	},
	{
		id: 1926,
		title: "Unisex Hooded Long Sleeve Tee",
		brand: "Bellacanvas",
		images: ["https://images.printify.com/api/catalog/67c9423773bff89c4f0c3893?s=520"],
		expected: ["long-sleeve", "Long sleeve shirt", "Clothing"],
	},
];

it.each(recorded)("classifies recorded $id: $title by product and audience", (row) => {
	const [group] = normalizeCatalog([row]);
	expect(group).toMatchObject({
		key: row.expected[0],
		name: row.expected[1],
		kind: row.expected[2],
		blueprintIds: [row.id],
		image: row.images[0],
	});
	// Classification must not depend on these regression IDs.
	const [renumbered] = normalizeCatalog([{ ...row, id: row.id + 100000 }]);
	expect(renumbered).toMatchObject({
		key: row.expected[0],
		name: row.expected[1],
		kind: row.expected[2],
	});
});

it("keeps adult headwear, infant products and pet bandanas disjoint", () => {
	const groups = normalizeCatalog(recorded);
	expect(groups.find((p) => p.key === "headband")?.blueprintIds).toEqual([625]);
	expect(groups.find((p) => p.key === "beanie")?.blueprintIds).toEqual([385]);
	expect(groups.find((p) => p.key === "pet-bandana")?.blueprintIds).toEqual([562, 563, 1672]);
	expect(groups.find((p) => p.key === "watch-band")?.blueprintIds).toEqual([426, 743]);
	const headwear = groups
		.filter((p) => p.kind === "Hats & accessories")
		.flatMap((p) => p.blueprintIds);
	for (const id of [667, 576, 426, 743, 562, 563, 1672]) expect(headwear).not.toContain(id);
});

it("chooses representative photos from the matching product, independent of input order", () => {
	const groups = normalizeCatalog(recorded.toReversed());
	const representatives = {
		"t-shirt": 5,
		hoodie: 66,
		beanie: 385,
		headband: 625,
		mug: 68,
		tote: 393,
		sticker: 384,
		"phone-case": 268,
		"long-sleeve": 41,
	};
	for (const [key, id] of Object.entries(representatives)) {
		expect(groups.find((p) => p.key === key)?.image).toBe(
			recorded.find((p) => p.id === id)?.images[0],
		);
	}
	expect(groups.find((p) => p.key === "canvas")?.blueprintIds).toEqual([555]);
	expect(groups.find((p) => p.key === "long-sleeve")?.blueprintIds).toEqual([41, 879, 1926]);
});
