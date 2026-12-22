const field = document.querySelector("[data-copy]");
const button = document.querySelector("[data-copy-button]");

button.addEventListener("click", async () => {
	await navigator.clipboard.writeText(field.value);
	button.textContent = "Copied";
});
