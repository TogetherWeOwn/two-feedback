# Item format

An item is one creative work: a shirt, a character, a logo, a film. It is a folder with `item.json` and its files, at `<type>/<id>/`. The site draws everything, so an item has no page of its own.

`node tools/feedback.ts check <folder>...` checks folders. `publish <folder>...` uploads them. A new item is private until Rick opens it.

## item.json

```json
{
	"title": "Free treasure",
	"kind": "T-shirt",
	"set": "Monsters and aliens",
	"isOnSale": false,
	"ownerNote": "Rick, December 22: the hook was hard to see.",
	"source": "source/shirt.py",
	"rebuild": "python3 source/shirt.py",
	"versions": [
		{
			"id": "v1",
			"made": "2026-12-21",
			"about": "A monster of the deep has gone fishing. The bait is a treasure chest.",
			"details": "T-shirt, black. $21.95 plus shipping",
			"media": [
				{ "src": "v1/front.webp", "alt": "The shirt from the front" },
				{ "src": "v1/art.webp", "alt": "The drawing on its own" }
			]
		},
		{
			"id": "v2",
			"made": "2026-12-22",
			"about": "A monster of the deep has gone fishing. The bait is a treasure chest.",
			"details": "T-shirt, black. $21.95 plus shipping",
			"media": [{ "src": "v2/front.webp", "alt": "The shirt from the front" }],
			"changed": "The person reaching in is bigger, and the hook is easier to see.",
			"why": "On the first shirt you had to look twice to get the joke."
		}
	]
}
```

| Field                       | Rule                                                                                                                                                                                                                                                      |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| folder name                 | The item's id. Lowercase letters, digits and hyphens. It is in the address, so it never changes.                                                                                                                                                          |
| `title`                     | What the work is called, at most 80 characters. Not the product.                                                                                                                                                                                          |
| `kind`                      | What it is, in the singular: "T-shirt", "Wallpaper", "Monster". People filter by it, so use the same words for the same thing.                                                                                                                            |
| `set`                       | Optional. A name for works that were made together.                                                                                                                                                                                                       |
| `isOnSale`                  | `true` only if people can buy it now.                                                                                                                                                                                                                     |
| `ownerNote`                 | Only Rick sees it, in the dashboard. What Rick said about it before, where it came from, a trademark question.                                                                                                                                            |
| `source`                    | Required for a new item. The file the work is made from, as a path from the item's folder. It can be outside that folder.                                                                                                                                 |
| `rebuild`                   | Required for a new item. The command that makes the files again from `source`. `check` doesn't run it.                                                                                                                                                    |
| `bell`                      | `true` only if the work is about a bell. Without it, a new item can't say "bell" or "bells" in `item.json`, `type.json`, its address, or the text of its files and `source`.                                                                              |
| `versions`                  | Oldest first. A new version is added at the end. People see it once Rick shows it.                                                                                                                                                                        |
| `versions[].id`             | `v1`, `v2` and so on. It never changes once the item is published.                                                                                                                                                                                        |
| `versions[].made`           | The date it was made.                                                                                                                                                                                                                                     |
| `versions[].about`          | One to three sentences for a guest.                                                                                                                                                                                                                       |
| `versions[].details`        | Optional. Size, color, price.                                                                                                                                                                                                                             |
| `versions[].media`          | One to 24 files, best first. The first one is the picture on the list. `alt` says what it shows. Films, pages and models need a `poster`, a picture. A picture can have a `full`, the same picture with more detail for people who zoom in.               |
| `versions[].productPhoto`   | Optional. `true` says that the first file in `media` is a real Printify product photo, so it has to be a picture. Leave it out for a drawing or a mockup we made. For merch, the site asks which of two versions people would buy only when both have it. |
| `versions[].picks`          | Optional. Names a person can mark, such as the stickers in one pack. `picksLabel` says what marking means.                                                                                                                                                |
| `versions[].options`        | Optional. Two to five answers, instead of the ones the type uses.                                                                                                                                                                                         |
| `versions[].changed`, `why` | Required for revisions within the same product. What a person can see is different, and the reason.                                                                                                                                                       |

`source`, `rebuild` and `bell` stay with us. `publish` doesn't upload them. An item that the site already has can leave them out.

## type.json

It sits in the folder above the items and describes the page they share.

```json
{
	"title": "Merch",
	"description": "Shirts, hats, mugs and more, for people who play games.",
	"position": 1,
	"options": [
		{ "value": "love", "label": "I love it", "tone": "good" },
		{ "value": "use", "label": "I'd use it", "tone": "good" },
		{ "value": "no", "label": "Not for me", "tone": "bad" }
	]
}
```

`tone` is `good`, `more` (promising, needs work) or `bad`.

## Files

- Pictures are WebP, at most 1600 pixels on the long side. `full` is WebP too, at the size of the original, up to 8000 pixels.
- Films are MP4 with H.264, at most 1080p.
- A small page is one HTML file with everything inside it. It opens on the whole screen. It can run scripts and WebAssembly, but it has no network, no cookies and no storage, and its links go nowhere.
- A 3D model is one `.glb` file. [3D models](#3d-models) says what goes in it.
- Everything people judge can be opened: a design for a website has the page, a game has a version to play, an animation has the film, a character has the 3D model. Pictures alone are for things that don't move.
- A file is at most 40 MB.
- The first picture still reads at 300 pixels wide.
- Nothing loads from another site.

## 3D models

```json
{
	"src": "v1/model.glb",
	"alt": "The guard in 3D. Turn, zoom, and try the poses",
	"poster": "v1/01.webp"
}
```

The site's viewer opens it. People can turn it, zoom in, change the light and see only its shape. It has more buttons for what it finds in the file:

| In the file                                                     | In the viewer                                                                                                              |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Animation clips                                                 | A button for each pose or movement, with the clip's name. The first one shows at the start. A pose is a clip with one key. |
| `KHR_materials_variants`                                        | A button for each look, with the variant's name.                                                                           |
| A node with `"extras": { "part": "House wall" }`                | A button that shows only this part. Nodes with the same name are one part.                                                 |
| `"extras": { "view": { "around": 35, "up": 10 } }` on the scene | The first view. `around` is degrees from the front toward the model's own left, and `up` is degrees above the horizon.     |
| `"light": "night"` next to `view`                               | The light at the start: `studio`, `daylight` or `night`.                                                                   |

- It is glTF 2.0 in meters. Y is up, the front faces +Z, and the lowest point is at 0. The viewer shows the model's height, so its size has to be right.
- A part needs one pose or movement that shows it well the whole time. Without one it gets no button.
- Pictures are inside the file, as WebP, PNG, JPEG or AVIF. On a phone they are shown at 2048 pixels at most.
- Draco, meshopt and KTX2 don't work, because they need code the site doesn't allow.
- The viewer has its own lights and camera, and leaves out the ones in the file.
- Names in the file are for guests too.

## What a guest must not see

`title`, `kind`, `set`, `about`, `details`, `alt`, `changed` and `why` are for guests. Leave out:

- Paths, commands, file names, or notes for whoever builds the designs.
- What a product costs us, our margin, or our supplier.
- Trademark or legal notes. Put those in `ownerNote`.
- What Rick thought of it, and our own favorites. They steer the answer.
- Anyone's real name, address or contact details.

## One merch design on several products

A merch item is a design that can appear on multiple products. Each version may specify `productKind` (up to 40 characters); otherwise it uses the item's `kind`. The newest visible version **of each product** is current. Held versions do not replace what guests can see. Revisions and comparisons stay within the same product kind, and comparisons still require real product photos on both sides. Use the same spelling for the same product.

For example, one design can have these versions (media and other required fields omitted here):

```json
[
	{ "id": "v1", "productKind": "Beanie" },
	{ "id": "v2", "productKind": "Headband" },
	{ "id": "v3", "productKind": "Beanie", "changed": "Larger drawing", "why": "Easier to see" }
]
```

Before v3 is shown, v1 and v2 are both current. Afterward v3 and v2 are current; v1 is the beanie's first revision. A first version of a different product needs no revision explanation. Existing explanations may remain unchanged when labeling older published versions.

To label already published v1/v2 safely, prepare a JSON file such as `{"v1":"Beanie","v2":"Headband"}` and run `node tools/feedback.ts label-products merch/design labels.json`. This metadata-only operation changes neither version IDs nor content, answers, visibility or held state. Retain the same labels in future source manifests. Do not republish media merely to label products. No actual item is changed by this repository update.

See [product interest](product-interest.md) for catalog setup, guest choices and approved outputs.
