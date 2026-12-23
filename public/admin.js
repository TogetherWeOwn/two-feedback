// Picks every item in the list at once, and shows how many are picked.
const all = document.querySelector("[data-all]");
const counter = document.querySelector("[data-count]");
const boxes = [...document.querySelectorAll('input[name="item"]')];
const buttons = [...document.querySelectorAll('button[name="visibility"]')];

function count() {
	const picked = boxes.filter((box) => box.checked).length;
	counter.textContent = `(${picked} picked)`;
	all.checked = picked > 0 && picked === boxes.length;
	for (const button of buttons) button.disabled = picked === 0;
}

all.addEventListener("change", () => {
	for (const box of boxes) box.checked = all.checked;
	count();
});
for (const box of boxes) box.addEventListener("change", count);
addEventListener("pageshow", count);
count();
