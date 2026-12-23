declare module "*.js?raw" {
	const text: string;
	export default text;
}

declare namespace Cloudflare {
	interface Env {
		MIGRATIONS: import("cloudflare:test").D1Migration[];
	}
}
