import importlib.util
import tempfile
import unittest
from pathlib import Path

MODULE_PATH = Path(__file__).resolve().parents[1] / "scripts" / "update_hypixel_data.py"
spec = importlib.util.spec_from_file_location("hypixel_importer", MODULE_PATH)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class HypixelImporterTests(unittest.TestCase):
    def test_stock_values_and_unlimited(self):
        self.assertEqual(module.stock_value("1.5k"), 1500)
        self.assertEqual(module.stock_value("2m"), 2_000_000)
        self.assertEqual(module.stock_value("1,250"), 1250)
        self.assertIsNone(module.stock_value("Unlimited"))

    def test_fire_sale_table_parser(self):
        markdown = """
| Name | Cost | Stock |
| --- | --- | --- |
| Example Skin | SkyBlock Gems | 1,250 |
| Another Skin | SkyBlock Gems | 2k |
"""
        parsed = module.parse_skin_table(markdown, "2026")
        self.assertEqual(parsed["exampleskin"]["maxStock"], 1250)
        self.assertEqual(parsed["anotherskin"]["maxStock"], 2000)

    def test_skin_parser_preserves_linked_variant_names(self):
        html = """
        <table>
          <tr><th>Name</th><th>Stock</th></tr>
          <tr><td><a href="/w/Baby_Skin_(Wise)">Baby Skin</a></td><td>500x</td></tr>
          <tr><td><a href="/w/Baby_Skin_(Young)">Baby Skin</a></td><td>500x</td></tr>
        </table>
        """
        parser = module.WikiHTMLParser()
        parser.feed(html)
        parsed = module.parse_skin_table(parser.markdown(), "Helmet Skins/2020")
        self.assertEqual(parsed["babyskinwise"]["maxStock"], 500)
        self.assertEqual(parsed["babyskinyoung"]["maxStock"], 500)

    def test_minion_parser_compact_seconds_and_tier_xii(self):
        rows = ["## Stats", "| Tier | Time Between Actions |", "| --- | --- |"]
        rows.extend(f"| {roman} | {16 - index}s |" for index, roman in enumerate(module.ROMAN))
        parsed = module.parse_minion("Acacia Minion", "\n".join(rows))
        self.assertEqual(parsed["type"], "Foraging")
        self.assertEqual(parsed["speeds"][1], 16)
        self.assertEqual(parsed["speeds"][12], 5)

    def test_minion_type_fallback_for_recent_fishing_minions(self):
        self.assertEqual(module.minion_family("Cod Minion"), "Fishing")
        self.assertEqual(module.minion_family("Sven Minion"), "Slayer")
        self.assertEqual(module.minion_family("Copper Minion"), "Mining")

    def test_skin_payload_joins_auction_data(self):
        skins = [{"name": "Example Skin", "maxStock": 1000}]
        auctions = [{"name": "Example Skin", "lowestBin": 123, "auctionCount": 2}]
        result = module.skin_payload(skins, auctions)
        self.assertEqual(result[0]["lowestBin"], 123)
        self.assertEqual(result[0]["auctionCount"], 2)

    def test_minion_link_discovery(self):
        markdown = "[Acacia Minion](https://hypixelskyblock.minecraft.wiki/w/Acacia_Minion)"
        self.assertEqual(module.minion_names(markdown), ["Acacia Minion"])


if __name__ == "__main__":
    unittest.main()
