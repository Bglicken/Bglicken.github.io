#!/usr/bin/env python3
"""Refresh public Steam Workshop statistics using Steam's public Web API."""
from datetime import datetime, timezone
from pathlib import Path
import json
import time
import urllib.error
import urllib.parse
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "steam-workshop-stats.json"

ITEMS = [
    {"id": "3669388196", "title": "1945 Armor & Artillery Tech"},
    {"id": "3642497243", "title": "1945 Extended Tech"},
    {"id": "2971770354", "title": "1944 Navy & Air Tech"},
    {"id": "2959477674", "title": "1945 Infantry & Support Tech"},
    {"id": "2928351334", "title": "1945 Industry & Electronics Tech"},
    {"id": "2880394027", "title": "The Breaking Bad Mod"},
    {"id": "2859278955", "title": "General's Corner (Multiplayer)"},
]

API_URL = "https://api.steampowered.com/ISteamRemoteStorage/GetPublishedFileDetails/v1/"
MAX_ATTEMPTS = 5


def fetch_details():
    form = {"itemcount": str(len(ITEMS))}
    for index, item in enumerate(ITEMS):
        form[f"publishedfileids[{index}]"] = item["id"]

    body = urllib.parse.urlencode(form).encode("utf-8")
    request = urllib.request.Request(
        API_URL,
        data=body,
        headers={
            "Content-Type": "application/x-www-form-urlencoded",
            "User-Agent": "BenGlickenPortfolioStats/2.0",
        },
        method="POST",
    )

    for attempt in range(MAX_ATTEMPTS):
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                payload = json.loads(response.read().decode("utf-8"))
            details = payload.get("response", {}).get("publishedfiledetails", [])
            if len(details) != len(ITEMS):
                raise RuntimeError(
                    f"Steam returned {len(details)} items; expected {len(ITEMS)}."
                )
            return details
        except urllib.error.HTTPError as error:
            if error.code not in (429, 500, 502, 503, 504) or attempt == MAX_ATTEMPTS - 1:
                raise
            delay = min(60, 5 * (2 ** attempt))
            print(f"Steam API returned HTTP {error.code}; retrying in {delay}s.")
            time.sleep(delay)
        except (urllib.error.URLError, TimeoutError):
            if attempt == MAX_ATTEMPTS - 1:
                raise
            delay = min(60, 5 * (2 ** attempt))
            print(f"Steam API request failed; retrying in {delay}s.")
            time.sleep(delay)


details = fetch_details()
results = []

for item, detail in zip(ITEMS, details):
    if int(detail.get("result", 0)) != 1:
        raise RuntimeError(
            f"Steam could not return valid data for Workshop item {item['id']}."
        )
    if "subscriptions" not in detail or "views" not in detail:
        raise RuntimeError(
            f"Steam response for item {item['id']} is missing views or subscriptions."
        )

    results.append({
        **item,
        "views": int(detail["views"]),
        "subscriptions": int(detail["subscriptions"]),
        "url": f"https://steamcommunity.com/sharedfiles/filedetails/?id={item['id']}",
    })

payload = {
    "updated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    "source": "Steam's public ISteamRemoteStorage GetPublishedFileDetails API",
    "aggregation_note": "Views and subscribers are summed across the listed Workshop items. Views are total item views, not unique visitors.",
    "items": results,
    "totals": {
        "views": sum(item["views"] for item in results),
        "subscriptions": sum(item["subscriptions"] for item in results),
    },
}

OUTPUT.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
print(f"Updated views and subscriber counts for {len(results)} Steam Workshop items.")
