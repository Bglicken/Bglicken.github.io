/**
 * Hypixel market-data collector.
 * Runs once per minute via Cloudflare Cron Triggers.
 * The browser never calls Hypixel; this Worker publishes snapshots to GitHub.
 */
const API = "https://api.hypixel.net/v2/skyblock";
const GH_API = "https://api.github.com/repos";

export default {
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(runCollection(env));
  },
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/health") {
      return Response.json({ ok: true, service: "hypixel-market-collector", schedule: "every minute" });
    }
    if (url.pathname === "/run" && request.method === "POST") {
      const supplied = request.headers.get("Authorization");
      if (!env.RUN_SECRET || supplied !== "Bearer " + env.RUN_SECRET) {
        return new Response("Unauthorized", { status: 401 });
      }
      await runCollection(env);
      return Response.json({ ok: true, completedAt: new Date().toISOString() });
    }
    return new Response("Not found", { status: 404 });
  }
};

async function runCollection(env) {
  validateEnv(env);
  const started = new Date().toISOString();
  console.log("Starting market collection", started);
  // Publish sequentially: both writes target the same Git branch, so
  // concurrent Contents API commits can race against the branch head.
  const errors = [];
  try { await updateAuction(env); }
  catch (error) { errors.push("Auction: " + String(error)); }
  try { await updateBazaar(env); }
  catch (error) { errors.push("Bazaar: " + String(error)); }
  if (errors.length) {
    console.error("One or more market feeds failed", errors);
    throw new Error(errors.join(" | "));
  }
  console.log("Market collection completed", new Date().toISOString());
}

function validateEnv(env) {
  for (const key of ["GH_TOKEN", "GH_OWNER", "GH_REPO", "GH_BRANCH", "STATE"]) {
    if (!env[key]) throw new Error("Missing Worker configuration: " + key);
  }
}

async function hypixelJson(url) {
  let last;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const response = await fetch(url, {
        headers: { "User-Agent": "BglickenHypixelDashboard/2.0", "Accept": "application/json" }
      });
      if (!response.ok) throw new Error("Hypixel HTTP " + response.status);
      const data = await response.json();
      if (data.success !== true) throw new Error("Hypixel API returned success=false");
      return data;
    } catch (error) {
      last = error;
      if (attempt < 4) await sleep(attempt * 750);
    }
  }
  throw last;
}

async function updateAuction(env) {
  const first = await hypixelJson(API + "/auctions?page=0");
  const generation = String(first.lastUpdated || "");
  const pageCount = Number(first.totalPages);
  const totalAuctions = Number(first.totalAuctions);
  if (!generation || !Number.isInteger(pageCount) || pageCount < 1 || !Number.isFinite(totalAuctions)) {
    throw new Error("Auction page 0 metadata was invalid");
  }

  const previousGeneration = await env.STATE.get("auction-generation");
  if (previousGeneration === generation) {
    console.log("Auction generation unchanged; skipping full snapshot", generation);
    return;
  }

  const pages = new Array(pageCount);
  pages[0] = first;
  const concurrency = 8;
  for (let start = 1; start < pageCount; start += concurrency) {
    const batch = [];
    for (let page = start; page < Math.min(start + concurrency, pageCount); page++) {
      batch.push((async () => {
        const data = await hypixelJson(API + "/auctions?page=" + page);
        if (Number(data.page) !== page || Number(data.totalPages) !== pageCount) {
          throw new Error("Auction page metadata mismatch on page " + page);
        }
        if (data.totalAuctions != null && Number(data.totalAuctions) !== totalAuctions) {
          throw new Error("Auction listing total mismatch on page " + page);
        }
        pages[page] = data;
      })());
    }
    await Promise.all(batch);
  }

  let rawCount = 0;
  const grouped = new Map();
  for (let page = 0; page < pages.length; page++) {
    const data = pages[page];
    if (!data || !Array.isArray(data.auctions)) throw new Error("Missing auction page " + page);
    rawCount += data.auctions.length;
    for (const listing of data.auctions) {
      if (!listing || listing.bin !== true) continue;
      const name = String(listing.item_name || "").trim();
      const price = Number(listing.starting_bid);
      if (!name || !Number.isFinite(price) || price <= 0) continue;
      const current = grouped.get(name) || { name, lowestBin: price, auctionCount: 0 };
      current.lowestBin = Math.min(current.lowestBin, price);
      current.auctionCount++;
      grouped.set(name, current);
    }
  }

  const finalFirst = await hypixelJson(API + "/auctions?page=0");
  if (String(finalFirst.lastUpdated) !== generation ||
      Number(finalFirst.totalPages) !== pageCount ||
      Number(finalFirst.totalAuctions) !== totalAuctions) {
    throw new Error("Auction generation changed while collecting; snapshot discarded");
  }
  if (rawCount !== totalAuctions) {
    throw new Error("Incomplete auction snapshot: collected " + rawCount + " of " + totalAuctions);
  }
  if (!grouped.size) throw new Error("Auction snapshot contained no BIN listings");

  const collectedAt = new Date().toISOString();
  const payload = {
    success: true,
    auction: [...grouped.values()].sort((a, b) => a.name.localeCompare(b.name)),
    count: grouped.size,
    lastAuctionUpdate: collectedAt,
    hypixelLastUpdated: Number(generation),
    source: "Hypixel SkyBlock Auction House"
  };
  await publishJson(env, "data/auction.json", payload, "auction");
  // Keep skin prices and AH listing counts aligned with this exact auction snapshot.
  await syncSkinAuctionData(env, payload);
  await env.STATE.put("auction-generation", generation);
  console.log("Published auction snapshot", { generation, pageCount, rawCount, uniqueItems: grouped.size });
}

async function syncSkinAuctionData(env, auctionPayload) {
  const path = "data/skins.json";
  const apiUrl = GH_API + "/" + env.GH_OWNER + "/" + env.GH_REPO +
    "/contents/" + path + "?ref=" + encodeURIComponent(env.GH_BRANCH);
  const response = await fetch(apiUrl, { headers: githubHeaders(env) });
  if (response.status === 404) {
    console.log("Skin feed does not exist yet; minute-level skin sync will begin after its first maintenance publish");
    return;
  }
  if (!response.ok) {
    throw new Error("Could not read skin feed for auction sync: HTTP " + response.status + " " + await response.text());
  }
  const file = await response.json();
  if (!file.content || file.encoding !== "base64") {
    throw new Error("Skin feed did not contain readable base64 JSON");
  }
  const decoded = atob(file.content.replace(/\s/g, ""));
  const bytes = Uint8Array.from(decoded, character => character.charCodeAt(0));
  const skinPayload = JSON.parse(new TextDecoder().decode(bytes));
  if (!Array.isArray(skinPayload.skins) || !skinPayload.skins.length) {
    throw new Error("Skin feed is missing its skins array");
  }

  const normalize = value => String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const auctionLookup = new Map(
    (auctionPayload.auction || []).map(item => [normalize(item.name), item])
  );
  for (const skin of skinPayload.skins) {
    const match = auctionLookup.get(normalize(skin.name));
    skin.lowestBin = match ? Number(match.lowestBin) || 0 : 0;
    skin.auctionCount = match ? Number(match.auctionCount) || 0 : 0;
  }
  // Keep the wiki timestamp intact: this is a price/count sync, not a wiki refresh.
  skinPayload.lastAuctionPriceUpdate = auctionPayload.lastAuctionUpdate;
  skinPayload.auctionSourceLastUpdated = auctionPayload.hypixelLastUpdated || null;
  await publishJson(env, path, skinPayload, "skins");
  console.log("Synchronized skin prices and AH counts from auction snapshot", {
    skins: skinPayload.skins.length,
    auctionTimestamp: auctionPayload.lastAuctionUpdate
  });
}

async function updateBazaar(env) {
  const data = await hypixelJson(API + "/bazaar");
  // This timestamp represents the successful API collection, not a browser
  // request or page refresh time.
  const collectedAt = new Date().toISOString();
  if (!data.products || typeof data.products !== "object" || !Object.keys(data.products).length) {
    throw new Error("Bazaar response was empty or invalid");
  }
  const products = [];
  for (const [id, product] of Object.entries(data.products)) {
    const q = product && product.quick_status;
    if (!q) throw new Error("Bazaar quick_status missing for " + id);

    const buyPrice = Number(q.buyPrice);
    const sellPrice = Number(q.sellPrice);
    const weeklySellVolume = Number(q.sellMovingWeek);
    const weeklyBuyVolume = Number(q.buyMovingWeek);
    if (![buyPrice, sellPrice, weeklySellVolume, weeklyBuyVolume].every(Number.isFinite)) {
      throw new Error("Invalid Bazaar values for " + id);
    }

    // Hypixel's summaries are ordered best-first: lowest sell offer and
    // highest buy offer. These are the executable instant-trade prices.
    const sellSummary = Array.isArray(product.sell_summary) ? product.sell_summary : [];
    const buySummary = Array.isArray(product.buy_summary) ? product.buy_summary : [];
    const instaBuyPrice = sellSummary.length ? Number(sellSummary[0].pricePerUnit) : 0;
    const instaSellPrice = buySummary.length ? Number(buySummary[0].pricePerUnit) : 0;
    if (![instaBuyPrice, instaSellPrice].every(Number.isFinite)) {
      throw new Error("Invalid Bazaar order-book prices for " + id);
    }

    products.push({
      name: id.replaceAll("_", " "),
      productId: id,
      instaBuyPrice,
      instaSellPrice,
      sellOrderPrice: sellPrice,
      buyOrderPrice: buyPrice,
      weeklySellVolume,
      weeklyBuyVolume,
      // Compatibility aliases for the existing frontend until it is migrated.
      buyPrice,
      sellPrice,
      spread: buyPrice - sellPrice,
      sellMovingWeek: weeklySellVolume,
      buyMovingWeek: weeklyBuyVolume
    });
  }
  products.sort((a, b) => a.name.localeCompare(b.name));
  const payload = {
    success: true,
    products,
    count: products.length,
    lastBazaarUpdate: collectedAt,
    source: "Hypixel SkyBlock Bazaar"
  };
  await publishJson(env, "data/bazaar.json", payload, "bazaar");
  console.log("Published Bazaar snapshot", products.length, "products at", collectedAt);
}

async function publishJson(env, path, payload, key) {
  const body = JSON.stringify(payload) + "\n";
  const digest = await sha256(body);
  if (await env.STATE.get(key + "-digest") === digest) {
    console.log(path + " unchanged; GitHub commit skipped");
    return;
  }

  const apiUrl = GH_API + "/" + env.GH_OWNER + "/" + env.GH_REPO + "/contents/" + path;
  const headers = githubHeaders(env);
  let sha = await env.STATE.get(key + "-blob-sha");
  if (!sha) {
    const existing = await fetch(apiUrl + "?ref=" + encodeURIComponent(env.GH_BRANCH), { headers });
    if (existing.status === 200) {
      const file = await existing.json();
      sha = file.sha;
    } else if (existing.status !== 404) {
      throw new Error("GitHub read failed for " + path + ": HTTP " + existing.status + " " + await existing.text());
    }
  }

  const content = bytesToBase64(new TextEncoder().encode(body));
  const commitMessage = "Update Hypixel " + ({ auction: "Auction House", bazaar: "Bazaar", skins: "Skin market data" }[key] || key) + " data";
  let response;
  for (let attempt = 1; attempt <= 2; attempt++) {
    response = await fetch(apiUrl, {
      method: "PUT",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({
        message: commitMessage,
        content,
        branch: env.GH_BRANCH,
        ...(sha ? { sha } : {})
      })
    });
    if (response.status !== 409 || attempt === 2) break;
    // The 15-minute wiki workflow may have updated skins.json since our
    // cached SHA was read. Refresh the SHA and retry this one commit.
    const latest = await fetch(apiUrl + "?ref=" + encodeURIComponent(env.GH_BRANCH), { headers });
    if (!latest.ok) throw new Error("GitHub SHA refresh failed for " + path + ": HTTP " + latest.status);
    sha = (await latest.json()).sha;
    if (!sha) throw new Error("GitHub did not return the current blob SHA for " + path);
  }
  if (!response.ok) {
    throw new Error("GitHub publish failed for " + path + ": HTTP " + response.status + " " + await response.text());
  }
  const result = await response.json();
  if (!result.content || !result.content.sha) throw new Error("GitHub did not return a content SHA for " + path);
  await env.STATE.put(key + "-blob-sha", result.content.sha);
  await env.STATE.put(key + "-digest", digest);
  await env.STATE.put(key + "-published-at", new Date().toISOString());
  console.log("Published", path, "commit", result.commit && result.commit.sha);
}

function githubHeaders(env) {
  return {
    "Authorization": "Bearer " + env.GH_TOKEN,
    "Accept": "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "Bglicken-Hypixel-Collector"
  };
}

async function sha256(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2, "0")).join("");
}
function bytesToBase64(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}
function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }
