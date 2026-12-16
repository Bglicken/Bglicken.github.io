/**
 * Lightweight minute scheduler for the Hypixel market-data pipeline.
 * The Free Worker only dispatches a GitHub Actions workflow; the runner
 * performs the full Hypixel scan outside the Worker's CPU/subrequest limits.
 */
const GH_API = "https://api.github.com/repos";

export default {
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(dispatchMarketRefresh(env, controller.scheduledTime));
  },
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/health") {
      return Response.json({
        ok: true,
        service: "hypixel-market-dispatcher",
        schedule: "every minute",
        collector: "GitHub Actions"
      });
    }
    if (url.pathname === "/run" && request.method === "POST") {
      const supplied = request.headers.get("Authorization");
      if (!env.RUN_SECRET || supplied !== "Bearer " + env.RUN_SECRET) {
        return new Response("Unauthorized", { status: 401 });
      }
      const result = await dispatchMarketRefresh(env, Date.now());
      return Response.json({ ok: true, dispatchedAt: result.dispatchedAt });
    }
    return new Response("Not found", { status: 404 });
  }
};

async function dispatchMarketRefresh(env, scheduledTime) {
  for (const key of ["GH_TOKEN", "GH_OWNER", "GH_REPO"]) {
    if (!env[key]) throw new Error("Missing Worker configuration: " + key);
  }

  const url = GH_API + "/" + env.GH_OWNER + "/" + env.GH_REPO + "/dispatches";
  const dispatchedAt = new Date().toISOString();
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Authorization": "Bearer " + env.GH_TOKEN,
      "Accept": "application/vnd.github+json",
      "Content-Type": "application/json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "Bglicken-Hypixel-Dispatcher"
    },
    body: JSON.stringify({
      event_type: "hypixel-market-refresh",
      client_payload: {
        requestedAt: dispatchedAt,
        scheduledTime: scheduledTime == null ? null : Number(scheduledTime),
        source: "cloudflare-worker"
      }
    })
  });

  if (response.status !== 204) {
    throw new Error("GitHub workflow dispatch failed: HTTP " + response.status + " " + await response.text());
  }

  console.log("Dispatched GitHub market collector", { dispatchedAt, scheduledTime });
  return { dispatchedAt };
}
