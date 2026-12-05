#!/usr/bin/env python3
"""Refresh public Steam Workshop statistics for all items on Bglicken's profile."""
from datetime import datetime, timezone
from html.parser import HTMLParser
from pathlib import Path
import json
import re
import time
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "steam-workshop-stats.json"

# All seven items currently listed on the supplied public Workshop profile.
ITEMS = [
    {"id": "3669388196", "title": "1945 Armor & Artillery Tech"},
    {"id": "3642497243", "title": "1945 Extended Tech"},
    {"id": "2971770354", "title": "1944 Navy & Air Tech"},
    {"id": "2959477674", "title": "1945 Infantry & Support Tech"},
    {"id": "2928351334", "title": "1945 Industry & Electronics Tech"},
    {"id": "2880394027", "title": "The Breaking Bad Mod"},
    {"id": "2859278955", "title": "General's Corner (Multiplayer)"},
]

class TextExtractor(HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts = []
    def handle_data(self, data):
        self.parts.append(data)

def extract_stat(text, label):
    match = re.search(r"([0-9][0-9,]*)\s*\|\s*" + re.escape(label), text, re.I)
    if not match:
        raise RuntimeError(f"Steam page did not contain '{label}'. Refusing to publish partial totals.")
    return int(match.group(1).replace(",", ""))

results = []
for index, item in enumerate(ITEMS):
    url = f"https://steamcommunity.com/sharedfiles/filedetails/?id={item['id']}"
    request = urllib.request.Request(
        url,
        headers={"User-Agent": "Mozilla/5.0 (compatible; BenGlickenPortfolioStats/1.0)"}
    )
    with urllib.request.urlopen(request, timeout=30) as response:
        html = response.read().decode("utf-8", errors="replace")
    parser = TextExtractor()
    parser.feed(html)
    text = re.sub(r"\s+", " ", " ".join(parser.parts))
    results.append({
        **item,
        "unique_visitors": extract_stat(text, "Unique Visitors"),
        "subscriptions": extract_stat(text, "Current Subscribers"),
        "url": url,
    })
    if index < len(ITEMS) - 1:
        time.sleep(2)

payload = {
    "updated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    "source": "Public Steam Community Workshop item pages",
    "aggregation_note": "Visitors and subscribers are summed across items. The visitor total is per-item unique visitors, not deduplicated people across the entire profile.",
    "items": results,
    "totals": {
        "unique_item_visitors": sum(item["unique_visitors"] for item in results),
        "subscriptions": sum(item["subscriptions"] for item in results),
    },
}
OUTPUT.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
print(f"Updated stats for {len(results)} Steam Workshop items.")
