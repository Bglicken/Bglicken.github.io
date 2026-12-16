# Cloudflare Hypixel market collector

This Worker collects only the two fast-changing market feeds:

- Auction House: checks Hypixel's page-0 generation each minute; downloads and validates all pages only when the generation changes.
- Bazaar: fetches every Bazaar product and its order-book summaries each minute.
- Each Bazaar product publishes `instaBuyPrice`, `instaSellPrice`, `sellOrderPrice`, `buyOrderPrice`, `weeklySellVolume`, and `weeklyBuyVolume`. The legacy `buyPrice`, `sellPrice`, `sellMovingWeek`, and `buyMovingWeek` aliases remain for frontend compatibility.
- `lastBazaarUpdate` is stamped immediately after the successful Hypixel API response is received, so it represents the source collection time rather than a webpage refresh time. Because this timestamp advances on each collection, the Bazaar JSON is published each minute.
- Publishes snapshots to `data/auction.json` and `data/bazaar.json` in `Bglicken/Bglicken.github.io`.
- Uses a Cloudflare KV namespace to retain the last generation, content hashes, and GitHub blob SHAs. Unchanged JSON is not committed.
- A separate GitHub Actions maintenance job publishes the slower Fire Sale skin and minion wiki feeds every 15 minutes to `data/skins.json` and `data/minions.json`.

The Worker is the only component that contacts Hypixel for these two feeds. The website should read the published JSON files only.

## Cloudflare setup (one-time)

1. In Cloudflare, open **Workers & Pages → KV** and create a namespace named `HYPixel_MARKET_STATE` (the name is only a label).
2. Copy its namespace ID into `wrangler.toml`, replacing `REPLACE_WITH_CLOUDFLARE_KV_NAMESPACE_ID`.
3. Create a Worker named `bglicken-hypixel-collector` and deploy this project (Workers & Pages → Create → Worker, then use **Edit code** to paste `src/index.js`, or deploy with Wrangler).
4. In the Worker **Settings → Variables and Secrets**, add:
   - `GH_OWNER` = `Bglicken` (text variable)
   - `GH_REPO` = `Bglicken.github.io` (text variable)
   - `GH_BRANCH` = `main` (text variable)
   - `GH_TOKEN` = a GitHub fine-grained personal access token (secret), limited to this repository with **Contents: Read and write**.
5. Bind the KV namespace to the Worker with variable name `STATE`.
6. Ensure the Cron Trigger is `* * * * *` (once per minute). The Wrangler config already declares this trigger.
7. Save and deploy. Check `https://<worker-subdomain>.workers.dev/health`; it should return JSON with `ok: true`.

Do not put the GitHub token in this repository or paste it into chat. If using the Cloudflare dashboard editor, add the variables/secrets there.

## Manual test

After deployment, add a secret named `RUN_SECRET` and send a POST request to `https://<worker-subdomain>.workers.dev/run` with header `Authorization: Bearer <RUN_SECRET>`. This is optional; the Cron Trigger runs automatically.

## Notes

- The first auction run performs a full page scan. Later runs skip that scan unless Hypixel's `lastUpdated` generation changes.
- A changed auction generation still requires one request per page to produce an accurate lowest-BIN and listing-count snapshot. A once-per-minute schedule cannot guarantee Hypixel will never rate-limit requests; the Worker uses bounded concurrency and retries, validates completeness, and preserves the last published file on failure.
- Bazaar and Auction JSON are published as separate commits only when their content changes.
- The separate 15-minute maintenance workflow publishes skins and minions without changing the frontend. The frontend remains untouched and continues using its current data path until a later migration.
