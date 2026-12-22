import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
	plugins: [
		cloudflareTest(async () => ({
			wrangler: { configPath: "./wrangler.jsonc" },
			miniflare: {
				bindings: {
					MIGRATIONS: await readD1Migrations("./migrations"),
					ACCESS_AUD: "test-audience",
					ACCESS_TEAM: "https://access.test",
					TURNSTILE_SITE_KEY: "test-site-key",
					TURNSTILE_SECRET: "test-secret",
					POPPY_WEBHOOK: "https://poppy.test/hook",
					// The hash of "rick@example.com".
					OWNER_EMAIL_SHA256: "5a36ba37c8ac170322982e15ff06bf1cd40617a7f47b8b517c134bd169c428fb",
					// The hash of "agent-key".
					AGENT_KEY_SHA256: "112a8d31e2b0fb3f207031fef32f7a7245f787b4d4e85b45f65aa5b83435368c",
				},
			},
		})),
	],
	test: { setupFiles: ["./test/setup.ts"] },
});
