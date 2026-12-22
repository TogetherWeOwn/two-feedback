# Round format

A round is one page that asks people about a set of designs. It is a folder with `round.json`, `index.html` and the pictures, films and fonts the page uses.

`tools/feedback publish <folder>` checks the folder and uploads it. The site adds saving, sending, names, emails and the bar at the bottom.

## round.json

```json
{
	"type": "merch",
	"slug": "round-4",
	"title": "24 new designs and 10 fixes",
	"description": "Shirts, hats, mugs and desk mats. Tell us which ones you'd wear or use.",
	"cover": "img/cover.webp",
	"made": "2026-12-22",
	"questions": [
		{
			"id": "f10",
			"label": "Free treasure (T-shirt)",
			"image": "img/f10.webp",
			"media": [
				{ "src": "img/f10.webp", "alt": "The shirt from the front" },
				{ "src": "img/f10-art.webp", "alt": "The drawing on its own" }
			],
			"revises": "round-3/d13",
			"changed": "The person reaching in is bigger, and the hook is easier to see.",
			"why": "On the first shirt you had to look twice to get the joke.",
			"options": [
				{ "value": "love", "label": "I love it", "tone": "good" },
				{ "value": "use", "label": "I'd use it", "tone": "good" },
				{ "value": "no", "label": "Not for me", "tone": "bad" }
			],
			"picks": ["Black", "Orange"]
		}
	]
}
```

| Field                                    | Rule                                                                                                                                                                           |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `type`, `slug`                           | Lowercase letters, digits and hyphens. The page is at `/<type>/<slug>/`.                                                                                                       |
| `title`                                  | At most 80 characters.                                                                                                                                                         |
| `description`                            | One or two sentences, at most 240 characters. It is shown on the list of rounds.                                                                                               |
| `cover`                                  | A picture in the folder, at least 800 pixels wide.                                                                                                                             |
| `made`                                   | The date the designs were made.                                                                                                                                                |
| `questions[].id`                         | Lowercase letters, digits and hyphens. It never changes once the round has answers.                                                                                            |
| `questions[].label`                      | What the design is called, in at most 80 characters.                                                                                                                           |
| `questions[].image`                      | Optional. A picture in the folder that shows the design. The dashboard shows it beside the answers.                                                                            |
| `questions[].media`                      | One to eight pictures or films that show the whole design. `alt` says what each one shows. A film also has a `poster`. The site shows them when this becomes an older version. |
| `questions[].revises`                    | Set it when this is a new version of a design from an earlier round of the same type: `<slug>/<id>` of the version it replaces.                                                |
| `questions[].changed`, `questions[].why` | Required with `revises`. One or two plain sentences each, at most 240 characters. `changed` is what a person can see is different. `why` is the reason.                        |
| `questions[].options`                    | Two to five answers. `tone` is `good`, `more` (promising, needs work) or `bad`.                                                                                                |
| `questions[].picks`                      | Optional. Names a person can mark as favorites inside one question.                                                                                                            |

## Versions

A design is one entry, however many versions it has. Give the new version a `revises` and publish the round. The site does the rest:

- The design appears only in the newest round that has it. Older rounds hide their card and link to the new one.
- The card opens on the newest version. A row of small pictures above it opens the older ones.
- Each version shows what changed and why, and has its own answers and note.
- Whoever can open the round also sees the older versions, even when those come from a round only Rick can open. The dashboard says so before Rick opens it.

Two questions in one round can't revise the same version. Alternatives that belong together are picks inside one question.

## index.html

The page owns its look. These attributes connect it to the site:

| Attribute            | Where                                                                                                                       |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `data-q="<id>"`      | On the element that holds one question. Each question in `round.json` has exactly one.                                      |
| `data-v="<value>"`   | On each answer `<button type="button">` inside that element. The site sets `aria-pressed`.                                  |
| `data-pick="<name>"` | On each favorite `<button type="button">` inside that element. The site sets `aria-pressed`.                                |
| `data-note`          | On a `<textarea>`. Inside a question it is that question's note. Outside every question it is the note for the whole round. |

Put `<script type="module" src="/feedback.js"></script>` before `</body>`.

The site saves answers on the device, fills them back in, draws the bar with the count and the **Send** button, and asks for a name and email. The page must not do any of that. Leave 96 pixels of space at the bottom of the page for the bar.

When the page is ready the site fires `feedback:ready` on `document`. Before that, it marks each card that moved to a newer round with `data-moved` and hides it. A page that counts its cards counts `[data-q]:not([data-moved])`, after that event. Text never states how many designs there are.

After each change the site fires `feedback:change` on `document`. `event.detail` is `{ answered: string[] }`. A filter for unanswered designs listens to it.

All paths are relative. Pictures, films and fonts are files in the folder, never `data:` addresses. The page loads nothing from another site.

## What a guest must not see

- Paths, commands, file names, or notes for whoever builds the designs.
- What a product costs us, our margin, or our supplier.
- Trademark or legal notes.
- Our own picks or favorites. They steer the answer.
- Words written to Rick, such as "paste your answers in our chat".
