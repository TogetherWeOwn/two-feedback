const field = document.querySelector("[data-copy]");
const button = document.querySelector("[data-copy-button]");

button.addEventListener("click", () => {
	void navigator.clipboard.writeText(field.value).then(
		() => {
			button.textContent = "Copied";
		},
		() => {
			console.error("Clipboard write failed");
		},
	);
});
