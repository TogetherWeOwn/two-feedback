const field = document.querySelector("[data-copy]");
const button = document.querySelector("[data-copy-button]");

button.addEventListener("click", () => {
	void navigator.clipboard.writeText(field.value).then(
		() => {
			button.textContent = "Copied";
		},
		(error) => {
			console.error("Clipboard write failed", error?.name ?? String(error));
		},
	);
});
