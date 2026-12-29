import { expect, it } from "vitest";
import { unstable_readConfig } from "wrangler";

it("enables Workers Issues for production", () => {
	const config = unstable_readConfig({ config: "wrangler.jsonc" });
	expect(config.observability?.issues?.enabled).toBe(true);
});
