#!/usr/bin/env python3
"""Hypixel SkyBlock data importer. Writes the former Apps Script JSON contract atomically; skin catalog is append-only and includes non-Fire-Sale sources."""
import argparse, json, logging, os, re, time, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from html import unescape
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
# A push touching this importer triggers the one-time/full bootstrap workflow.
OUT = ROOT / "data" / "hypixel.json"
AUCTION_OUT = ROOT / "data" / "auction.json"
REGULAR_AUCTIONS_OUT = ROOT / "data" / "regular-auctions.json"
regular_auctions = []
BAZAAR_OUT = ROOT / "data" / "bazaar.json"
SKINS_OUT = ROOT / "data" / "skins.json"
MINIONS_OUT = ROOT / "data" / "minions.json"
AUCTION = "https://api.hypixel.net/v2/skyblock/auctions"
BAZAAR = "https://api.hypixel.net/v2/skyblock/bazaar"
WIKI_API = "https://hypixelskyblock.minecraft.wiki/api.php"
YEARS = ["2026", "2025", "2024", "2023", "2022", "2021", "2020"]
ROMAN = ["I","II","III","IV","V","VI","VII","VIII","IX","X","XI","XII"]
FAMILIES = {
 "Farming":["Cactus","Carrot","Chicken","Cocoa Beans","Cow","Melon","Mushroom","Nether Wart","Pig","Potato","Pumpkin","Rabbit","Sheep","Sugar Cane","Sunflower","Wheat"],
 "Mining":["Cobblestone","Coal","Diamond","Emerald","End Stone","Glowstone","Gold","Gravel","Hard Stone","Ice","Iron","Lapis","Mithril","Mycelium","Obsidian","Quartz","Red Sand","Redstone","Sand","Snow","Copper"],
 "Combat":["Blaze","Cave Spider","Creeper","Enderman","Ghast","Magma Cube","Skeleton","Slime","Spider","Zombie"],
 "Slayer":["Inferno","Revenant","Tarantula","Vampire","Voidling","Sven"],
 "Foraging":["Acacia","Birch","Dark Oak","Flower","Jungle","Oak","Spruce"],
 "Fishing":["Clay","Lily Pad","Cod","Salmon","Pufferfish","Tropical Fish","Sponge","Squid"]
}

def stamp():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00","Z")

def get_text(url, tries=3):
    error = None
    for n in range(1, tries + 1):
        try:
            req = urllib.request.Request(url, headers={"User-Agent":"BglickenHypixelDashboard/1.0","Accept":"application/json, text/plain, */*"})
            with urllib.request.urlopen(req, timeout=45) as r:
                if r.status != 200: raise RuntimeError("HTTP " + str(r.status))
                return r.read().decode(r.headers.get_content_charset() or "utf-8", errors="replace")
        except Exception as e:
            error = e
            logging.warning("%s/%s %s: %s", n, tries, url, e)
            if n < tries: time.sleep(n)
    raise RuntimeError("Request failed: " + url + " — " + str(error))

def get_json(url):
    value = json.loads(get_text(url))
    if not isinstance(value, dict): raise RuntimeError("Expected JSON object.")
    return value

class WikiHTMLParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.lines = []
        self.table_depth = 0
        self.current_table = None
        self.current_row = None
        self.current_cell = None
        self.current_cell_attrs = {}
        self.current_col = 0
        self.rowspan_cells = {}
        self.current_rowspan_cells = {}
        self.current_heading = None
        self.current_heading_level = 2
        self.current_anchor = None

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag in ("h2", "h3", "h4"):
            self.current_heading_level = int(tag[1])
            self.current_heading = []
        elif tag == "table":
            if self.table_depth == 0:
                self.current_table = []
                self.rowspan_cells = {}
            self.table_depth += 1
        elif tag == "tr" and self.table_depth:
            self.current_row = []
            self.current_col = 0
            self.current_rowspan_cells = {}
            # Fire Sale tables use rowspan for shared stock values across
            # grouped cosmetics. Expand those cells into each affected row.
            for column, (remaining, value) in self.rowspan_cells.items():
                if remaining > 0:
                    while len(self.current_row) <= column:
                        self.current_row.append("")
                    self.current_row[column] = value
                    self.current_rowspan_cells[column] = (remaining - 1, value)
        elif tag in ("th", "td") and self.table_depth:
            self.current_cell = []
            self.current_cell_attrs = attrs
        elif tag == "a":
            self.current_anchor = {"href": attrs.get("href", ""), "text": []}

    def handle_data(self, data):
        if self.current_cell is not None:
            self.current_cell.append(data)
        if self.current_heading is not None:
            self.current_heading.append(data)
        if self.current_anchor is not None:
            self.current_anchor["text"].append(data)

    def handle_endtag(self, tag):
        if tag in ("th", "td") and self.current_cell is not None:
            value = " ".join("".join(self.current_cell).split())
            if self.current_row is not None:
                while self.current_col < len(self.current_row) and self.current_row[self.current_col] != "":
                    self.current_col += 1
                rowspan = max(1, int(self.current_cell_attrs.get("rowspan", 1) or 1))
                colspan = max(1, int(self.current_cell_attrs.get("colspan", 1) or 1))
                while len(self.current_row) <= self.current_col:
                    self.current_row.append("")
                self.current_row[self.current_col] = value
                if rowspan > 1:
                    self.current_rowspan_cells[self.current_col] = (rowspan - 1, value)
                for offset in range(1, colspan):
                    while len(self.current_row) <= self.current_col + offset:
                        self.current_row.append("")
                    self.current_row[self.current_col + offset] = ""
                self.current_col += colspan
            self.current_cell = None
            self.current_cell_attrs = {}
        elif tag == "tr" and self.current_row is not None:
            if self.current_table is not None and self.current_row:
                self.current_table.append(self.current_row)
            self.rowspan_cells = self.current_rowspan_cells
            self.current_row = None
        elif tag == "table" and self.table_depth:
            self.table_depth -= 1
            if self.table_depth == 0 and self.current_table is not None:
                for row in self.current_table:
                    if row:
                        self.lines.append("| " + " | ".join(row) + " |")
                self.current_table = None
                self.rowspan_cells = {}
        elif tag in ("h2", "h3", "h4") and self.current_heading is not None:
            heading = " ".join("".join(self.current_heading).split())
            if heading:
                self.lines.append("#" * self.current_heading_level + " " + heading)
            self.current_heading = None
        elif tag == "a" and self.current_anchor is not None:
            href = self.current_anchor["href"]
            label = " ".join("".join(self.current_anchor["text"]).split())
            path = urllib.parse.urlparse(href).path
            slug = path.split("/w/", 1)[-1] if "/w/" in path else path.rsplit("/", 1)[-1]
            slug = urllib.parse.unquote(slug).replace("_", " ").strip()
            if self.current_cell is not None and self.table_depth:
                # Use the linked page title inside table cells. Display labels
                # can repeat for distinct cosmetics (for example Baby Skin
                # variants), while their link slugs retain the unique item name.
                self.current_cell = [slug or label]
            elif slug.lower().endswith(" minion"):
                self.lines.append("[[" + slug + "|" + (label or slug) + "]]")
            self.current_anchor = None

    def markdown(self):
        return "\n".join(self.lines)

def get_wikitext(title):
    params = urllib.parse.urlencode({
        "action": "parse",
        "page": title,
        "prop": "text",
        "format": "json"
    })
    data = get_json(WIKI_API + "?" + params)
    parsed = data.get("parse") or {}
    rendered = parsed.get("text")
    if isinstance(rendered, dict):
        rendered = rendered.get("*")
    if not isinstance(rendered, str) or not rendered.strip():
        raise RuntimeError("MediaWiki API returned no rendered page for " + title)
    parser = WikiHTMLParser()
    parser.feed(rendered)
    return parser.markdown()

def norm(s):
    return re.sub(r"[^a-z0-9]", "", str(s or "").lower())

def auction_page(page):
    error = None
    for n in range(1, 6):
        try:
            d = get_json(AUCTION + "?page=" + str(page))
            if d.get("success") is not True or not isinstance(d.get("auctions"), list): raise RuntimeError("Invalid auction response.")
            if int(d.get("page", -1)) != page or int(d.get("totalPages", 0)) < 1: raise RuntimeError("Invalid page metadata.")
            if "lastUpdated" not in d: raise RuntimeError("Missing lastUpdated.")
            return d
        except Exception as e:
            error = e
            if n < 5: time.sleep(.5*n)
    raise RuntimeError("Auction page " + str(page) + " failed: " + str(error))

def fetch_auctions():
    global regular_auctions
    regular_auctions = []
    """
    Fetch one complete Hypixel auction snapshot.

    Pages are requested concurrently so the full snapshot is much less likely
    to overlap Hypixel's roughly once-per-minute auction refresh. Every page
    must agree on the snapshot metadata, and the combined raw listing count
    must match totalAuctions before any grouped data is returned.
    """
    last = None
    for snapshot in range(1, 6):
        regular_auctions = []
        try:
            first = auction_page(0)
            ts = first["lastUpdated"]
            pages = int(first["totalPages"])
            total = int(first.get("totalAuctions", -1))
            if pages < 1 or total < 1:
                raise RuntimeError("Invalid auction snapshot totals.")

            results = [None] * pages
            results[0] = first
            if pages > 1:
                # A modest worker count keeps the import fast without flooding
                # the public API or creating unnecessary rate-limit pressure.
                with ThreadPoolExecutor(max_workers=8) as pool:
                    futures = {pool.submit(auction_page, p): p for p in range(1, pages)}
                    for future, page_number in futures.items():
                        results[page_number] = future.result()

            raw_count = 0
            by_name = {}
            for page_number, page_data in enumerate(results):
                if not isinstance(page_data, dict):
                    raise RuntimeError("Auction page %s was not retrieved." % page_number)
                if int(page_data.get("page", -1)) != page_number:
                    raise RuntimeError("Auction page index mismatch at page %s." % page_number)
                # Hypixel can serve page responses from different cache generations:
                # lastUpdated is not reliable as a per-page equality check. Validate
                # structural metadata for every page, then compare page 0 before and
                # after the scan to ensure the overall snapshot window stayed stable.
                if int(page_data.get("totalPages", 0)) != pages:
                    raise RuntimeError(
                        "Auction page count changed at page %s: expected %s, got %s."
                        % (page_number, pages, page_data.get("totalPages"))
                    )
                rows = page_data.get("auctions")
                if not isinstance(rows, list):
                    raise RuntimeError("Auction page %s has no listing array." % page_number)
                raw_count += len(rows)
                for auction in rows:
                    if not isinstance(auction, dict):
                        continue
                    if not auction.get("bin"):
                        name = str(auction.get("item_name") or "").strip()
                        try:
                            end_ms = int(auction.get("end") or 0)
                            starting_bid = int(auction.get("starting_bid") or 0)
                            highest_bid = int(auction.get("highest_bid_amount") or 0)
                        except (TypeError, ValueError):
                            continue
                        if name and end_ms > int(time.time() * 1000) and starting_bid > 0:
                            regular_auctions.append({
                                "uuid": str(auction.get("uuid") or ""),
                                "name": name,
                                "startingBid": starting_bid,
                                "currentBid": max(starting_bid, highest_bid),
                                "end": end_ms,
                                "tier": str(auction.get("tier") or ""),
                                "category": str(auction.get("category") or "")
                            })
                        continue
                    name = str(auction.get("item_name") or "").strip()
                    try:
                        price = float(auction.get("starting_bid"))
                    except (TypeError, ValueError):
                        continue
                    if not name or price <= 0:
                        continue
                    item = by_name.setdefault(name, {"name": name, "lowestBin": price, "auctionCount": 0})
                    item["lowestBin"] = min(item["lowestBin"], price)
                    item["auctionCount"] += 1

            # Re-read page 0 after all pages have been collected. Comparing the
            # same page's generation avoids false failures from page-specific cache
            # metadata while still detecting a refresh during the import.
            final_first = auction_page(0)
            if final_first.get("lastUpdated") != ts:
                raise RuntimeError(
                    "Auction snapshot changed during retrieval: page 0 changed from %s to %s."
                    % (ts, final_first.get("lastUpdated"))
                )
            if int(final_first.get("totalPages", 0)) != pages:
                raise RuntimeError("Auction page count changed during retrieval.")
            final_total = final_first.get("totalAuctions")
            if total >= 0 and final_total is not None and int(final_total) != total:
                raise RuntimeError("Auction listing total changed during retrieval.")
            if total >= 0 and raw_count != total:
                raise RuntimeError(
                    "Incomplete auction snapshot: received %s of %s listings."
                    % (raw_count, total)
                )
            if not by_name:
                raise RuntimeError("No BIN listings found.")
            regular_auctions.sort(key=lambda x: x["end"])
            logging.info(
                "Validated auction snapshot %s: %s pages, %s listings, %s BIN item names, %s active regular auctions.",
                ts, pages, raw_count, len(by_name), len(regular_auctions)
            )
            return sorted(by_name.values(), key=lambda x: x["name"].casefold())
        except Exception as e:
            last = e
            logging.warning("Snapshot %s/5 failed: %s", snapshot, e)
            if snapshot < 5:
                time.sleep(min(snapshot * 2, 8))
    raise RuntimeError("All auction snapshot attempts failed; previous data preserved: " + str(last))

def fetch_bazaar():
    d=get_json(BAZAAR); products=d.get("products")
    if d.get("success") is not True or not isinstance(products,dict) or not products: raise RuntimeError("Invalid/empty Bazaar response.")
    out=[]
    for key,p in products.items():
        q=p.get("quick_status") if isinstance(p,dict) else None
        if not isinstance(q,dict): raise RuntimeError("Missing quick_status: "+key)
        try: buy,sell,sv,bv=[float(q[k]) for k in ("buyPrice","sellPrice","sellMovingWeek","buyMovingWeek")]
        except (KeyError,TypeError,ValueError): raise RuntimeError("Invalid Bazaar values: "+key)
        # Hypixel's Bazaar summary names are from the order creator's side:
        # buy_summary contains sell offers (asks), while sell_summary contains
        # buy orders (bids). An instant buy consumes the cheapest ask; an
        # instant sell consumes the highest bid.
        sell_summary=p.get("sell_summary") if isinstance(p.get("sell_summary"),list) else []
        buy_summary=p.get("buy_summary") if isinstance(p.get("buy_summary"),list) else []
        insta_buy=float(buy_summary[0].get("pricePerUnit",0)) if buy_summary else 0
        insta_sell=float(sell_summary[0].get("pricePerUnit",0)) if sell_summary else 0
        if not all(__import__("math").isfinite(v) for v in (buy,sell,sv,bv,insta_buy,insta_sell)):
            raise RuntimeError("Non-finite Bazaar values: "+key)
        out.append({
            "name":key.replace("_"," "),"productId":key,
            "instaBuyPrice":insta_buy,"instaSellPrice":insta_sell,
            "sellOrderPrice":buy,"buyOrderPrice":sell,
            "weeklySellVolume":sv,"weeklyBuyVolume":bv,
            "buyPrice":buy,"sellPrice":sell,"spread":buy-sell,
            "sellMovingWeek":sv,"buyMovingWeek":bv
        })
    return sorted(out,key=lambda x:x["name"].casefold())

def clean(s):
    s=re.sub(r"!?\[([^\]]+)\]\([^)]+\)",r"\1",str(s or ""))
    s=re.sub(r"\[\[([^|\]]+)\|([^\]]+)\]\]",r"\2",s)
    s=re.sub(r"\[\[([^\]]+)\]\]",r"\1",s)
    s=re.sub(r"<[^>]*>"," ",s).replace(chr(96),"").replace("**","").replace("__","")
    return re.sub(r"\s+"," ",unescape(s).replace("\xa0"," ")).strip()

def stock_value(s):
    s=clean(s).lower()
    if not s or re.match(r"^unlimited\b",s): return None
    m=re.match(r"^([\d,]+(?:\.\d+)?)\s*([kmb])?\s*x?$",s)
    if not m: return None
    n=float(m.group(1).replace(",",""))*{"k":1e3,"m":1e6,"b":1e9,None:1}[m.group(2)]
    return round(n) if n>0 else None

def parse_skin_table(md, source):
    out = {}
    name_col = -1
    stock_col = -1
    found = False
    examined = 0

    for line in md.splitlines():
        line = line.strip()
        if not line.startswith("|"):
            continue
        cells = [cell.strip() for cell in line.strip("|").split("|")]
        if len(cells) < 2:
            continue

        heads = [re.sub("[^a-z]", "", clean(cell).lower()) for cell in cells]
        ni = next((i for i, head in enumerate(heads) if head in ("name", "cosmetic", "skin", "item")), -1)
        si = next((i for i, head in enumerate(heads) if head in ("stock", "maximumstock")), -1)
        if ni >= 0:
            name_col = ni
            stock_col = si
            found = True
            continue

        if not found or name_col < 0 or len(cells) <= name_col:
            continue
        if all(re.fullmatch(r":?-{2,}:?", cell.replace(" ", "")) for cell in cells):
            continue

        examined += 1
        name = clean(cells[name_col])
        if not name or re.match(r"^(name|cosmetic|skin|item)$", name, re.I) or re.match(r"^total\b", name, re.I):
            continue

        qty = None
        if stock_col >= 0 and len(cells) > stock_col:
            qty = stock_value(cells[stock_col])
        if qty is None and stock_col >= 0:
            qty = next(
                (value for cell in cells[stock_col + 1:] if (value := stock_value(cell)) is not None),
                None
            )
        # Only publish skins with a known, positive maximum stock.
        # Missing and unlimited stock values are not represented as zero.
        if qty is None or qty <= 0:
            continue

        key = norm(name)
        if key and (key not in out or qty > out[key]["maxStock"]):
            out[key] = {"name": name, "maxStock": qty}

    if not found:
        raise RuntimeError("Skin source " + source + ": no supported name table found.")
    logging.info("Skin source %s: %s rows examined, %s unique.", source, examined, len(out))
    return out

def fetch_skins(existing, full_scan=False):
    """
    Treat the skin catalog as append-only.

    The initial/full rebuild reads the aggregate Fire Sale history plus the
    individual year pages to recover entries that may be absent from one view.
    Normal maintenance runs read only the current year's page, then merge those
    discoveries into the existing catalog. Existing records are never removed,
    and a previously recorded maximum stock is never reduced.
    """
    existing = existing if isinstance(existing, list) else []
    combined = {}
    if full_scan or not existing:
        sources = (
            ["Fire Sale/Events"] +
            ["Fire Sale/Events/" + year for year in YEARS] +
            ["Pet Skins", "Helmet Skins/Non-Fire Sale List"]
        )
    else:
        current_year = str(datetime.now(timezone.utc).year)
        sources = [
            "Fire Sale/Events/" + current_year,
            "Pet Skins",
            "Helmet Skins/Non-Fire Sale List"
        ]

    for source in sources:
        table = parse_skin_table(get_wikitext(source), source)
        if not table and source != "Helmet Skins/Non-Fire Sale List":
            raise RuntimeError("Fire Sale source returned no skin records: " + source)
        # The non-Fire-Sale helmet list has no maximum-stock column by design.
        # Empty results there are expected; only stock-backed entries belong here.
        logging.info("Fire Sale source %s: %s unique records.", source, len(table))
        for key, value in table.items():
            if key not in combined or value["maxStock"] > combined[key]["maxStock"]:
                combined[key] = value

    # This legacy 2023 Fire Sale rune has a documented finite stock, but
    # is absent from the migrated wiki page's current table.
    legacy_stock = {"Meow Music Rune III": 8000}
    for name, stock in legacy_stock.items():
        key = norm(name)
        if key not in combined or stock > combined[key]["maxStock"]:
            combined[key] = {"name": name, "maxStock": stock}

    old = {
        norm(item.get("name")): item
        for item in existing
        if item.get("name") and int(item.get("maxStock", 0) or 0) > 0
    }
    for key, value in old.items():
        if key not in combined:
            combined[key] = {
                "name": value["name"],
                "maxStock": int(value.get("maxStock", 0) or 0)
            }
        else:
            try:
                combined[key]["maxStock"] = max(
                    int(value.get("maxStock", 0) or 0),
                    int(combined[key]["maxStock"])
                )
            except (TypeError, ValueError):
                pass

    if full_scan and len(combined) < len(old):
        raise RuntimeError(
            "Full Fire Sale catalog scan found fewer records than the saved catalog; "
            "existing published catalog was not changed."
        )
    if len(combined) < len(old):
        raise RuntimeError("Skin catalog unexpectedly shrank; refusing to publish.")

    logging.info(
        "Merged Fire Sale catalog: %s new total records (%s previously saved).",
        len(combined), len(old)
    )
    return sorted(combined.values(), key=lambda item: item["name"].casefold())

def minion_names(md):
    """
    Discover every minion page linked from the wiki's Minions index.
    Accept both absolute and relative wiki links, and use the page slug when
    the displayed link text is not the canonical minion name.
    """
    names = set()
    link_pattern = re.compile(
        r"\[([^\]]*)\]\((?:(?:https?://hypixelskyblock\.minecraft\.wiki)?/?w/)?([^\s)#]+)(?:#[^)]*)?\)",
        re.I
    )
    for title, raw_slug in link_pattern.findall(md):
        slug = urllib.parse.unquote(raw_slug.split("#")[0].rstrip("/"))
        slug = slug.rsplit("/", 1)[-1]
        if not re.search(r"(?:^|_)Minion$", slug, re.I):
            continue
        title = clean(title)
        if title.lower().endswith(" minion") and "/" not in title:
            name = title
        else:
            name = slug.replace("_", " ")
        if name.lower().endswith(" minion"):
            names.add(name)

    # The wiki's rendered page (including the r.jina.ai text view) can expose
    # internal links as 【link-id†Display Name】 instead of Markdown URLs.
    # Its List of Minions table labels every entry with "Max Tier: XI/XII".
    rendered_links = re.findall(
        r"【\d+†([^】]+)】\s*Max Tier:\s*(?:XI|XII)\b",
        md,
        re.I
    )
    for display_name in rendered_links:
        title = clean(display_name)
        if title:
            names.add(title if title.lower().endswith(" minion") else title + " Minion")

    # MediaWiki API wikitext uses [[Page title|display text]] links.
    wiki_links = re.findall(r"\[\[([^|\]]+)(?:\|([^\]]+))?\]\]", md)
    for target, display in wiki_links:
        target = clean(target.split("#", 1)[0]).replace("_", " ")
        title = clean(display or target)
        if target.lower().endswith(" minion") or title.lower().endswith(" minion"):
            name = title if title.lower().endswith(" minion") else target
            if name.lower().endswith(" minion"):
                names.add(name)

    if not names:
        # Fallback for rendered wiki indexes whose links are emitted as HTML.
        html_links = re.compile(
            r"""<a[^>]+href=["'](?:https?://hypixelskyblock\.minecraft\.wiki)?/?w/([^"?#]+)[^>]*>(.*?)</a>""",
            re.I | re.S
        )
        for raw_slug, raw_title in html_links.findall(md):
            slug = urllib.parse.unquote(raw_slug.rsplit("/", 1)[-1])
            if re.search(r"(?:^|_)Minion$", slug, re.I):
                title = clean(re.sub(r"<[^>]+>", " ", raw_title))
                name = title if title.lower().endswith(" minion") else slug.replace("_", " ")
                if name.lower().endswith(" minion"):
                    names.add(name)
    return sorted(names, key=str.casefold)


def minion_family(name):
    base = re.sub(r"\s+Minion$", "", name, flags=re.I).casefold()
    for family, names in FAMILIES.items():
        if any(n.casefold() == base for n in names):
            return family
    return None


def parse_minion(name, md):
    md = unescape(md.replace("\r", ""))
    family_match = re.search(
        r"\b(Combat|Farming|Fishing|Foraging|Mining|Slayer)\s+Minions\b",
        md,
        re.I
    )
    family = family_match.group(1).title() if family_match else minion_family(name)
    if not family:
        raise RuntimeError("Could not identify minion type: " + name)

    heading = re.search(
        r"^(?:#{1,4}\s*Stats\s*#*|={2,4}\s*Stats\s*={2,4})\s*$",
        md,
        re.I | re.M
    )
    if not heading:
        raise RuntimeError("Stats section missing: " + name)
    section = md[heading.start():]
    next_heading = re.search(r"^(?:#{1,4}\s+(?!Stats\b)|={2,4}\s*(?!Stats\b))", section[1:], re.I | re.M)
    if next_heading:
        section = section[:next_heading.start() + 1]

    speeds = {}
    for line in section.splitlines():
        if "|" not in line:
            continue
        cells = [cell.strip().replace(chr(96), "").upper() for cell in line.split("|")]
        for index, cell in enumerate(cells):
            if cell not in ROMAN:
                continue
            tier = ROMAN.index(cell) + 1
            match = re.search(
                r"([\d,]+(?:\.\d+)?)\s*(?:seconds?|secs?|s)\b",
                " ".join(cells[index + 1:]),
                re.I
            )
            if match:
                value = float(match.group(1).replace(",", ""))
                if value > 0:
                    speeds[tier] = value
            break

    # Every minion page must provide its full standard tier progression.
    # Tier XII is optional and represented as "No" for XI-cap minions,
    # the exact marker consumed by the existing Minions UI.
    missing = [ROMAN[tier - 1] for tier in range(1, 12) if tier not in speeds]
    if missing:
        raise RuntimeError("Missing tier speed(s) " + ", ".join(missing) + ": " + name)
    return {
        "name": re.sub(r"\s+Minion$", "", name, flags=re.I).strip(),
        "type": family,
        "maxTier": 12 if 12 in speeds else 11,
        "speeds": speeds
    }


def fetch_minions():
    index = get_wikitext("Minions")
    # "Fishing" is a category label, not an obtainable minion.
    # Exclude the false-positive page so it cannot inflate the tier total.
    names = [
        name for name in minion_names(index)
        if norm(re.sub(r"\s+Minion$", "", name, flags=re.I)) != norm("Fishing")
    ]
    if len(names) < 40:
        raise RuntimeError("Wiki index returned fewer than 40 minions; refusing to publish an incomplete list.")

    records = {}
    for index, name in enumerate(names, 1):
        slug = urllib.parse.quote(name.replace(" ", "_"), safe="")
        page_text = get_wikitext(name.replace(" ", "_"))
        record = parse_minion(name, page_text)
        key = norm(record["name"])
        if not key:
            raise RuntimeError("Minion page produced an empty normalized name: " + name)
        if key in records:
            raise RuntimeError("Duplicate minion after normalization: " + name)
        records[key] = record
        logging.info("Minion %d/%d: %s (%s, tier %s)", index, len(names),
                     record["name"], record["type"], record["maxTier"])
        time.sleep(.15)

    if len(records) != len(names):
        raise RuntimeError("Not all unique minion pages were parsed; refusing to publish.")

    output = []
    for record in sorted(records.values(), key=lambda item: item["name"].casefold()):
        row = {"name": record["name"], "type": record["type"]}
        for tier in range(1, 13):
            row["t%dSpeed" % tier] = record["speeds"].get(
                tier, "No" if tier == 12 and record["maxTier"] < 12 else ""
            )
        output.append(row)
    return output

def load_data():
    if not OUT.exists():
        return {"success":True,"refreshCompleted":False,"auction":[],"skins":[],"count":0,"products":[],"minions":[],"servedAt":None,"lastAuctionUpdate":None,"lastSkinUpdate":None,"lastMinionUpdate":None}
    d=json.loads(OUT.read_text(encoding="utf-8"))
    if not isinstance(d,dict): raise RuntimeError("Existing JSON invalid; refusing overwrite.")
    return d

def skin_payload(skins,auctions):
    lookup={norm(x["name"]):x for x in auctions}
    return [
        {"name":s["name"],"maxStock":int(s["maxStock"]),"lowestBin":lookup.get(norm(s["name"]),{}).get("lowestBin",0),"auctionCount":lookup.get(norm(s["name"]),{}).get("auctionCount",0)}
        for s in skins
        if s.get("name") and str(s.get("maxStock", "")).strip().isdigit() and int(s.get("maxStock", 0)) > 0
    ]

def write_atomic(d):
    OUT.parent.mkdir(parents=True,exist_ok=True)
    tmp=OUT.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(d,ensure_ascii=False,separators=(",",":"))+"\n",encoding="utf-8")
    os.replace(tmp,OUT)

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--mode",choices=("auction","market","skins","minions","maintenance","all"),default="all")
    mode=p.parse_args().mode
    if mode == "maintenance":
        # Slow-changing wiki feeds are collected separately from the minute-level
        # market Worker. Keep their own source timestamps and publish only these
        # files, so the frontend can migrate independently later.
        existing_skins=[]
        if SKINS_OUT.exists():
            existing_skins=json.loads(SKINS_OUT.read_text(encoding="utf-8")).get("skins",[])
        auction_payload={}
        if AUCTION_OUT.exists():
            auction_payload=json.loads(AUCTION_OUT.read_text(encoding="utf-8"))
        auctions=auction_payload.get("auction",[])
        # Re-scan the complete historical catalog during maintenance. The
        # previous incremental mode checked only the current year, which meant
        # skins missed by the original bootstrap could never be discovered from
        # older Fire Sale years. fetch_skins remains append-only and preserves
        # the highest previously recorded stock value.
        skins=skin_payload(fetch_skins(existing_skins, full_scan=True),auctions)
        skin_output={"success":True,"skins":skins,"count":len(skins),"lastSkinUpdate":stamp(),"lastAuctionPriceUpdate":auction_payload.get("lastAuctionUpdate"),"auctionSourceLastUpdated":auction_payload.get("hypixelLastUpdated"),"source":"Hypixel SkyBlock Fire Sale Wiki"}
        SKINS_OUT.parent.mkdir(parents=True,exist_ok=True)
        skin_tmp=SKINS_OUT.with_suffix(".json.tmp")
        skin_tmp.write_text(json.dumps(skin_output,ensure_ascii=False,separators=(",",":"))+"\n",encoding="utf-8")
        os.replace(skin_tmp,SKINS_OUT)
        logging.info("Published %s skins to %s.",len(skins),SKINS_OUT)

        # Publish minions independently so a parsing issue cannot prevent a
        # valid Fire Sale skin refresh from being saved.
        minions=fetch_minions()
        minion_output={"success":True,"minions":minions,"count":len(minions),"lastMinionUpdate":stamp(),"source":"Hypixel SkyBlock Minion Wiki"}
        MINIONS_OUT.parent.mkdir(parents=True,exist_ok=True)
        minion_tmp=MINIONS_OUT.with_suffix(".json.tmp")
        minion_tmp.write_text(json.dumps(minion_output,ensure_ascii=False,separators=(",",":"))+"\n",encoding="utf-8")
        os.replace(minion_tmp,MINIONS_OUT)
        logging.info("Published %s minions to %s.",len(minions),MINIONS_OUT)
        return
    if mode == "auction":
        auctions=fetch_auctions()
        AUCTION_OUT.parent.mkdir(parents=True,exist_ok=True)
        payload={"success":True,"auction":auctions,"count":len(auctions),"lastAuctionUpdate":stamp(),"servedAt":stamp()}
        regular_payload={"success":True,"auctions":regular_auctions,"count":len(regular_auctions),"lastAuctionUpdate":payload["lastAuctionUpdate"]}
        REGULAR_AUCTIONS_OUT.parent.mkdir(parents=True,exist_ok=True)
        regular_tmp=REGULAR_AUCTIONS_OUT.with_suffix(".json.tmp")
        regular_tmp.write_text(json.dumps(regular_payload,ensure_ascii=False,separators=(",",":"))+"\n",encoding="utf-8")
        os.replace(regular_tmp,REGULAR_AUCTIONS_OUT)
        tmp=AUCTION_OUT.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(payload,ensure_ascii=False,separators=(",",":"))+"\n",encoding="utf-8")
        os.replace(tmp,AUCTION_OUT)
        logging.info("Published %s Auction House items to %s.",len(auctions),AUCTION_OUT)
        return
    if mode == "skins":
        existing_skins = []
        if SKINS_OUT.exists():
            existing_skins = json.loads(SKINS_OUT.read_text(encoding="utf-8")).get("skins", [])
        auction_payload = {}
        if AUCTION_OUT.exists():
            auction_payload = json.loads(AUCTION_OUT.read_text(encoding="utf-8"))
        auctions = auction_payload.get("auction", [])
        skins = skin_payload(fetch_skins(existing_skins, full_scan=True), auctions)
        skin_output = {
            "success": True,
            "skins": skins,
            "count": len(skins),
            "lastSkinUpdate": stamp(),
            "lastAuctionPriceUpdate": auction_payload.get("lastAuctionUpdate"),
            "source": "Hypixel SkyBlock Wiki"
        }
        SKINS_OUT.parent.mkdir(parents=True, exist_ok=True)
        skin_tmp = SKINS_OUT.with_suffix(".json.tmp")
        skin_tmp.write_text(json.dumps(skin_output, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
        os.replace(skin_tmp, SKINS_OUT)
        logging.info("Published %s skins to %s.", len(skins), SKINS_OUT)
        return
    if mode == "market":
        auctions=fetch_auctions()
        auction_stamp=stamp()
        bazaar=fetch_bazaar()
        bazaar_stamp=stamp()
        auction_payload={"success":True,"auction":auctions,"count":len(auctions),"lastAuctionUpdate":auction_stamp,"servedAt":auction_stamp,"source":"Hypixel SkyBlock Auction House"}
        regular_payload={"success":True,"auctions":regular_auctions,"count":len(regular_auctions),"lastAuctionUpdate":auction_stamp,"source":"Hypixel SkyBlock regular auctions"}
        REGULAR_AUCTIONS_OUT.parent.mkdir(parents=True,exist_ok=True)
        regular_tmp=REGULAR_AUCTIONS_OUT.with_suffix(".json.tmp")
        regular_tmp.write_text(json.dumps(regular_payload,ensure_ascii=False,separators=(",",":"))+"\n",encoding="utf-8")
        os.replace(regular_tmp,REGULAR_AUCTIONS_OUT)
        bazaar_payload={"success":True,"products":bazaar,"count":len(bazaar),"lastBazaarUpdate":bazaar_stamp,"source":"Hypixel SkyBlock Bazaar"}
        skin_payload_to_write=None
        if SKINS_OUT.exists():
            current_skins=json.loads(SKINS_OUT.read_text(encoding="utf-8"))
            if not isinstance(current_skins,dict) or not isinstance(current_skins.get("skins"),list):
                raise RuntimeError("Existing skins.json is invalid; refusing to overwrite.")
            current_skins["skins"]=skin_payload(current_skins["skins"],auctions)
            current_skins["lastAuctionPriceUpdate"]=auction_stamp
            skin_payload_to_write=current_skins
        for path,payload in ((AUCTION_OUT,auction_payload),(BAZAAR_OUT,bazaar_payload)):
            path.parent.mkdir(parents=True,exist_ok=True)
            tmp=path.with_suffix(".json.tmp")
            tmp.write_text(json.dumps(payload,ensure_ascii=False,separators=(",",":"))+"\n",encoding="utf-8")
            os.replace(tmp,path)
            logging.info("Published %s records to %s.",payload["count"],path)
        if skin_payload_to_write is not None:
            tmp=SKINS_OUT.with_suffix(".json.tmp")
            tmp.write_text(json.dumps(skin_payload_to_write,ensure_ascii=False,separators=(",",":"))+"\n",encoding="utf-8")
            os.replace(tmp,SKINS_OUT)
            logging.info("Synchronized %s skins to Auction House snapshot.",len(skin_payload_to_write["skins"]))
        return
    d=load_data()
    if mode in ("market","all"):
        d["auction"]=fetch_auctions(); d["products"]=fetch_bazaar(); d["count"]=len(d["products"])
        d["lastAuctionUpdate"]=stamp(); d["lastBazaarUpdate"]=stamp()
    if mode in ("skins","all"):
        d["skins"]=skin_payload(fetch_skins(d.get("skins",[]), full_scan=True),d.get("auction",[])); d["lastSkinUpdate"]=stamp()
    if mode in ("minions","all"):
        d["minions"]=fetch_minions(); d["lastMinionUpdate"]=stamp()
    if not all(d.get(k) for k in ("auction","products","skins","minions")):
        raise RuntimeError("A required dataset is empty; existing published data preserved.")
    if mode in ("market","all"): d["skins"]=skin_payload(d["skins"],d["auction"])
    d.update({"success":True,"refreshCompleted":True,"servedAt":stamp()})
    write_atomic(d)
    logging.info("Published %s auctions, %s Bazaar products, %s skins, %s minions.",len(d["auction"]),len(d["products"]),len(d["skins"]),len(d["minions"]))

if __name__=="__main__":
    logging.basicConfig(level=logging.INFO,format="%(asctime)s %(levelname)s %(message)s")
    try: main()
    except Exception as e:
        logging.exception("Refresh failed; last good JSON was preserved: %s",e)
        raise SystemExit(1)
