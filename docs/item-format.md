# Item format

An item is one creative work: a shirt, a character, a logo, a film. It is a folder with `item.json` and its pictures and films, at `<type>/<id>/`. The site draws everything, so an item has no page of its own.

`node tools/feedback.ts check <folder>...` checks folders. `publish <folder>...` uploads them. A new item is private until Rick opens it.

## item.json

```json
{
	"title": "Free treasure",
	"kind": "T-shirt",
	"set": "Monsters and aliens",
	"isOnSale": false,
	"ownerNote": "Rick, December 22: the hook was hard to see.",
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

| Field                       | Rule                                                                                                                                                                                                                                        |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| folder name                 | The item's id. Lowercase letters, digits and hyphens. It is in the address, so it never changes.                                                                                                                                            |
| `title`                     | What the work is called, at most 80 characters. Not the product.                                                                                                                                                                            |
| `kind`                      | What it is, in the singular: "T-shirt", "Wallpaper", "Monster". People filter by it, so use the same words for the same thing.                                                                                                              |
| `set`                       | Optional. A name for works that were made together.                                                                                                                                                                                         |
| `isOnSale`                  | `true` only if people can buy it now.                                                                                                                                                                                                       |
| `ownerNote`                 | Only Rick sees it, in the dashboard. What Rick said about it before, where it came from, a trademark question.                                                                                                                              |
| `versions`                  | Oldest first. A new version is added at the end. People see it once Rick shows it.                                                                                                                                                          |
| `versions[].id`             | `v1`, `v2` and so on. It never changes once the item is published.                                                                                                                                                                          |
| `versions[].made`           | The date it was made.                                                                                                                                                                                                                       |
| `versions[].about`          | One to three sentences for a guest.                                                                                                                                                                                                         |
| `versions[].details`        | Optional. Size, color, price.                                                                                                                                                                                                               |
| `versions[].media`          | One to 24 files, best first. The first one is the picture on the list. `alt` says what it shows. A film or a small page needs a `poster`, a picture. A picture can have a `full`, the same picture with more detail for people who zoom in. |
| `versions[].picks`          | Optional. Names a person can mark, such as the stickers in one pack. `picksLabel` says what marking means.                                                                                                                                  |
| `versions[].options`        | Optional. Two to five answers, instead of the ones the type uses.                                                                                                                                                                           |
| `versions[].changed`, `why` | Required from the second version on. What a person can see is different, and the reason.                                                                                                                                                    |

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
- Everything people judge can be opened: a design for a website has the page, a game has a version to play, an animation has the film. Pictures alone are for things that don't move.
- A file is at most 40 MB.
- The first picture still reads at 300 pixels wide.
- Nothing loads from another site.

## What a guest must not see

`title`, `kind`, `set`, `about`, `details`, `alt`, `changed` and `why` are for guests. Leave out:

- Paths, commands, file names, or notes for whoever builds the designs.
- What a product costs us, our margin, or our supplier.
- Trademark or legal notes. Put those in `ownerNote`.
- What Rick thought of it, and our own favorites. They steer the answer.
- Anyone's real name, address or contact details.
