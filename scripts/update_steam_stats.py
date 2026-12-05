#!/usr/bin/env python3
"""Refresh public Steam Workshop item statistics for the portfolio."""
from html.parser import HTMLParser
from pathlib import Path
from datetime import datetime, timezone
import json
import re
import time
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "steam-workshop-stats.json"

# All items currently published on the creator's Hearts of Iron IV Workshop page.
ITEMS = [
    {"id": "3669388196", "title": "1945 Armor & Artillery Tech"},
    {"id": "3642497243", "title": "1945 Extended Tech"},
    {"id": "2971770354", "title": "1944 Navy & Air Tech"},
    {"id": "2959477674", "title": "1945 Infantry & Support Tech"},
    {"id": "2928351334", "title": "1945 Industry & Electronics Tech"},
    {"id": "2859278955", "title": "General's Corner (Multiplayer)"},
]

class TextExtractor(HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts = []
    def handle_data(self, data):
        self.parts.append(data)

def read_stat(text, label):
    match = re.search(r"([0-9][0-9,]*)\\s*\\|\\s*" + re.escape(label), text, re.I)
    if not match:
        raise ValueError(f"Could not find Steam statistic: {label}")
    return int(match.group(1).replace(",", ""))

results = []
for index, item in enumerate(ITEMS):
    url = f"https://steamcommunity.com/sharedfiles/filedetails/?id={item['id']}"
    request = urllib.request.Request(
        url,
        headers={"User-Agent": "Mozilla/5.0 (compatible; PortfolioStats/1.0)"}
    )
    with urllib.request.urlopen(request, timeout=30) as response:
        html = response.read().decode("utf-8", errors="replace")

    parser = TextExtractor()
    parser.feed(html)
    text = re.sub(r"\\s+", " ", " ".join(parser.parts))
    results.append({
        **item,
        "unique_visitors": read_stat(text, "Unique Visitors"),
        "subscriptions": read_stat(text, "Current Subscribers"),
        "url": url,
    })
    if index < len(ITEMS) - 1:
        time.sleep(2)

payload = {
    "updated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    "source": "Public Steam Community Workshop item pages",
    "aggregation_note": "Unique visitors and subscriptions are summed per item. A person subscribed to or visiting multiple items can be counted more than once.",
    "items": results,
    "totals": {
        "unique_item_visitors": sum(item["unique_visitors"] for item in results),
        "subscriptions": sum(item["subscriptions"] for item in results),
    },
}
OUTPUT.write_text(json.dumps(payload, indent=2) + "\\n", encoding="utf-8")
print(f"Updated Steam Workshop statistics for {len(results)} items.")
