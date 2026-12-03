"""Testy zdroje nabídek pro sestavení webu: python3 tests/softreal_build.test.py"""
import datetime, pathlib, sys, unittest
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent / "tools"))
import softreal

NOW = datetime.datetime(2026, 12, 2, 12, 0, tzinfo=datetime.timezone.utc)
def row(i, state="active", **data):
    base = dict(title=f"Byt {i}", type="Byt", city="Cheb", rent_czk=12000)
    base.update(data)
    return dict(softreal_id=str(i), slug=f"byt-{i}", state=state, data=base, photos=[], rented_at=None, updated_at="2026-12-01T10:00:00Z")


class T(unittest.TestCase):
    def test_lokalita_podle_okresu(self):
        import importlib, os
        os.environ.setdefault("USE_SAMPLE", "1")
        b = importlib.import_module("build")
        self.assertEqual(b.place_of(dict(city="Horní Slavkov", okres="Sokolov")), "Sokolov")
        self.assertEqual(b.place_of(dict(city="Chodov", okres="Sokolov")), "Chodov")            # vlastní stránka má přednost
        self.assertEqual(b.place_of(dict(city="Ostrov", okres="Karlovy Vary")), "Ostrov")
        self.assertEqual(b.place_of(dict(city="Aš", okres="Cheb")), "Cheb")
        self.assertEqual(b.place_of(dict(city="Nejdek", okres="okres Karlovy Vary")), "Karlovy Vary")
        self.assertEqual(b.place_of(dict(city="Plzeň", okres="Plzeň-město")), "Plzeň")          # mimo kraj zůstane obec
        self.assertEqual(b.place_of(dict(city="Horní Slavkov")), "Horní Slavkov")               # starší záznam bez okresu

    def test_pronajate_zmizi_po_lhute(self):
        old = row(1, "rented"); old["rented_at"] = "2026-10-01T00:00:00Z"            # 62 dní
        new = row(2, "rented"); new["rented_at"] = "2026-11-20T00:00:00Z"            # 12 dní
        r = softreal.rows_to_listings([old, new, row(3)], now=NOW, rented_days=30)
        self.assertEqual([l["id"] for l in r], ["2", "3"])

    def test_skryte_a_neznamy_stav_se_nezobrazi(self):
        self.assertEqual(softreal.rows_to_listings([row(1, "hidden"), row(2, "neco")], now=NOW), [])

    def test_trideni_aktivni_rezervovane_pronajate(self):
        a = row(1, "rented"); a["rented_at"] = "2026-12-01T00:00:00Z"
        out = softreal.normalize(softreal.rows_to_listings([a, row(2, "reserved"), row(3, "active")], now=NOW))
        self.assertEqual([l["status"] for l in out], ["active", "reserved", "rented"])

    def test_cena_na_dotaz_a_slug(self):
        l = softreal.normalize([dict(id="7", title="Byt v Chebu", type="Byt", city="Cheb", rent_czk=None)])[0]
        self.assertIsNone(l["rent_czk"]); self.assertEqual(l["slug"], "byt-v-chebu-7"); self.assertEqual(l["status"], "active")
        self.assertEqual(softreal.normalize([dict(id="8", title="x", type="Byt", city="Cheb", rent_czk="0")])[0]["rent_czk"], None)

    def test_slug_z_databaze_se_zachova(self):
        self.assertEqual(softreal.normalize(softreal.rows_to_listings([row(5)], now=NOW))[0]["slug"], "byt-5")

    def test_fotky_jen_https_a_nahled(self):
        l = softreal.normalize([dict(id="1", title="x", type="Byt", city="Cheb", photos=[
            {"url": "https://a.cz/1.jpg", "thumb": "https://a.cz/1-t.jpg", "alt": "A"}, {"url": "http://a.cz/2.jpg"}, {"url": "https://a.cz/3.jpg"}])])[0]
        self.assertEqual([p["url"] for p in l["photos"]], ["https://a.cz/1.jpg", "https://a.cz/3.jpg"])
        self.assertEqual([p["thumb"] for p in l["photos"]], ["https://a.cz/1-t.jpg", "https://a.cz/3.jpg"])

    def test_neuplne_zaznamy_a_duplicity(self):
        out = softreal.normalize([dict(id="1", title="x", type="Byt", city="Cheb"), dict(id="1", title="y", type="Byt", city="Cheb"), dict(id="2", title="", type="Byt", city="Cheb")])
        self.assertEqual([l["id"] for l in out], ["1"])

    def test_bez_pripojeni_prazdny_seznam(self):
        import os
        for k in ("SUPABASE_URL", "SUPABASE_ANON_KEY"): os.environ.pop(k, None)
        self.assertEqual(softreal.load(), [])


if __name__ == "__main__":
    unittest.main()
