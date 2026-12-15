/**
 * Cloudflare Worker refresh bridge.
 * Add a Worker secret named GITHUB_TOKEN with Actions: write access
 * restricted to Bglicken/Bglicken.github.io.
 */
const ORIGIN = "https://bglicken.github.io";
const REPO = "Bglicken/Bglicken.github.io";
const WORKFLOW = "update-hypixel-data.yml";
const COOLDOWN = 90;

export default {
  async fetch(request, env, ctx) {
    const origin = request.headers.get("Origin") || "";
    const headers = {
      "Access-Control-Allow-Origin": ORIGIN,
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Max-Age": "86400",
      "Vary": "Origin"
    };
    if (origin !== ORIGIN) return new Response("Origin not allowed.", {status:403});
    if (request.method === "OPTIONS") return new Response(null,{status:204,headers});
    if (request.method !== "POST" || new URL(request.url).pathname !== "/refresh")
      return new Response("Not found.",{status:404,headers});
    if (!env.GITHUB_TOKEN) return new Response(JSON.stringify({error:"GITHUB_TOKEN secret is missing."}),{status:503,headers:{...headers,"Content-Type":"application/json"}});

    const cache = caches.default;
    const key = new Request(new URL("/__hypixel-refresh-cooldown", request.url).toString());
    if (await cache.match(key)) return new Response(JSON.stringify({error:"Refresh cooldown active. Please wait 90 seconds."}),{
      status:429,headers:{...headers,"Content-Type":"application/json","Retry-After":String(COOLDOWN)}
    });

    const response = await fetch("https://api.github.com/repos/"+REPO+"/actions/workflows/"+WORKFLOW+"/dispatches",{
      method:"POST",
      headers:{
        "Authorization":"Bearer "+env.GITHUB_TOKEN,
        "Accept":"application/vnd.github+json",
        "X-GitHub-Api-Version":"2022-11-28",
        "Content-Type":"application/json",
        "User-Agent":"Bglicken-Hypixel-Dashboard"
      },
      body:JSON.stringify({ref:"main",inputs:{mode:"all"}})
    });
    if (!response.ok) return new Response(JSON.stringify({error:"GitHub failed to start the refresh workflow.",detail:(await response.text()).slice(0,400)}),{
      status:502,headers:{...headers,"Content-Type":"application/json"}
    });
    ctx.waitUntil(cache.put(key,new Response("cooldown"),{expirationTtl:COOLDOWN}));
    return new Response(JSON.stringify({accepted:true}),{status:202,headers:{...headers,"Content-Type":"application/json"}});
  }
};
