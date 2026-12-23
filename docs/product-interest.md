# Products for one design

Merch asks “What would you want this on?” once per item. These optional, multiple selections can be sent without rating a version. They use the same device, address confirmation, approval, trust, edit and deletion rules as ordinary answers. Editing a product selection only reopens that answer for approval. Sending identical selections does not reopen it or add another count.

Product choices are a separate feedback row keyed by item and respondent, never a fake version or comparison. Migration 0005 preserves the old feedback IDs and every old field. The guest API accepts `interests: {"item-slug": ["t-shirt", "beanie"]}`; an empty list clears that item's choices. Omitted entries do not change anything. Private items and held versions retain their existing access checks. Product interest is optional and does not mark unanswered current product versions as complete.

## Catalog setup and cold start

The release sets the Worker secret `PRINTIFY_CATALOG_TOKEN` from the GitHub Actions secret of the same name. Its only scope must be `catalog.read`. Never put it in `wrangler.jsonc`, a file in Git, logs, a browser or a CLI argument. This feature does not use a shop, retrieve credentials, create products, or publish anything to Printify.

The existing five-minute schedule refreshes at 08:00 UTC each day, and right away while there is no catalog yet. It makes a single GET to `https://api.printify.com/v1/catalog/blueprints.json`, with the application's User-Agent. The [official v1 catalog schema](https://developers.printify.com/#catalog) supplies IDs, titles, brands and image URL arrays; there is no popularity ranking. The short Popular list is an editorial UI choice, not a claim about API ranking.

Before the first successful scheduled refresh, feedback still works and the picker explains that choices are not ready. An absent secret is harmless to the site, but the release stops with an error when GitHub has none. A malformed product or one with an unsafe image is left out and counted in the log. Empty, duplicate-ID, oversized, failed or timed-out responses, and ones where more than one product in ten is odd, never replace the last good catalog. Catalog errors are contained independently of scheduled feedback batch delivery. The log says why, without the upstream body or the credential.

The catalog is validated and normalized before a single atomic D1 upsert replaces the snapshot. Similar products share permanent keys such as `t-shirt`. Never rename a released key. Newly matching blueprints join the group automatically. Specific product nouns take precedence over material or sleeve-length words. Baby, children’s and pet wearables have separate keys and labels, while watch bands belong to Tech. Unmatched blueprints use `blueprint-<real id>` and keep their complete searchable title and brand. Retired groups remain in the snapshot so old selections retain their labels. Only a respondent who already selected a retired option can retain it; anyone can remove their own choice. Reintroduced products recover the same key.

Browsers receive same-origin image paths only. The Worker fetches only known catalog URLs on `https://images.printify.com`, without credentials and without redirects. It asks for Printify's 320 pixel copy (`?s=320`), because the originals run to several megabytes. It checks size and raster signatures and caches the image in R2 under a URL-derived key. SVG/HTML are never served. A failed image download does not erase the catalog or feedback. Cached images have a one-hour browser lifetime; the R2 key changes with the source URL. No user-supplied proxy URLs are accepted.

## Approved output

`node tools/feedback.ts results merch/item` includes `productInterest` per item:

```json
{
	"key": "t-shirt",
	"productType": "T-shirt",
	"approvedCount": 2,
	"blueprintIds": [5, 9],
	"available": true
}
```

The IDs above are examples from the official schema, not a complete current group. Each respondent counts once for each selected product type. `batch <id>` includes only approved rows in that batch; `results` includes all approved answers. Items with only product interest are included. Empty or unavailable groups have no matching current blueprint IDs. Rick's own product picks are visible on the approval page and item dashboard. The store is live. Poppy uses these outputs only to prepare unpublished local design drafts for review. Approval here does not authorize creating or editing Printify products, publishing listings, changing the live store, or accessing a shop. Any downstream production action needs separate authorization.

## Verification provenance

Tests use small official-schema fixtures, including titles such as `Men's Cotton Crew Tee` and `Women's Favorite Tee`. The external visual evidence uses 1,376 unique real blueprint IDs and Printify image URLs recorded from public blueprint image sitemaps on December 23, 2026. Recorded titles and brands were derived from product URL slugs. That recording is not a live authenticated API response. Bulk catalog data, local sample content and evidence are intentionally outside Git.

The live catalog was read on December 23, 2026: 3,136 products become 891 choices in 11 kinds. 41 of them have more than 100 photos.
