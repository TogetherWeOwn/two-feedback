// The files of one item on the dashboard, one group for each version.
import { showMedia } from "./viewer.js";

for (const box of document.querySelectorAll("[data-media]")) {
	box.replaceChildren(...showMedia(JSON.parse(box.dataset.media)));
}
