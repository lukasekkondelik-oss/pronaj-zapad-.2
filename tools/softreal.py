"""Zdroj nabídek: Supabase (tabulku `listings` plní webhook /api/softreal, viz docs/SOFTREAL.md).

Při sestavení webu se čtou jen zobrazitelné nabídky (stav active, reserved, rented) pod anonymním klíčem. Databázová pravidla
(RLS) dovolují veřejnosti číst jen tyto řádky a jen zobrazitelná data; syrová data ze Softrealu jsou neveřejná.

Výstup `load()` je seznam nabídek v jednotném tvaru, který používá build.py:
  id, slug, status (active|reserved|rented), title, type, disposition, city, district, area_m2, floor, rent_czk (nebo None = cena na dotaz),
  price_note, fees_czk, deposit_czk, available_from, furnished, energy_class, description, features [str],
  photos [{url, thumb, alt}], contact_name, contact_phone, published_at, updated_at, rented_at
"""
import datetime, json, os, re, unicodedata, urllib.parse, urllib.request

REQUIRED = ("id", "title", "type", "city")
RENTED_VISIBLE_DAYS = int(os.environ.get("RENTED_VISIBLE_DAYS", "30") or 30)   # jak dlouho zůstane pronajatá nabídka na webu se štítkem
ORDER = {"active": 0, "reserved": 1, "rented": 2}


class FeedError(Exception):
    """Nabídky nejdou načíst. Build se má zastavit a hosting ponechá předchozí funkční verzi webu."""


def slugify(t):
    t = unicodedata.normalize("NFKD", str(t)).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "-", t).strip("-")


def fetch_rows():
    """Řádky nabídek z Supabase, nebo None, když není nastavené připojení (např. místní sestavení)."""
    url, key = os.environ.get("SUPABASE_URL", "").rstrip("/"), os.environ.get("SUPABASE_ANON_KEY", "")
    if not url or not key:
        return None
    q = "select=softreal_id,slug,state,data,photos,rented_at,updated_at&state=in.(active,reserved,rented)&order=updated_at.desc&limit=500"
    req = urllib.request.Request(f"{url}/rest/v1/listings?{q}", headers={"apikey": key, "Authorization": "Bearer " + key})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.loads(r.read().decode("utf-8"))
    except Exception as e:  # síť, HTTP chyba, timeout
        raise FeedError(f"Načtení nabídek ze Supabase selhalo: {e}")


def _parse_ts(s):
    try:
        return datetime.datetime.fromisoformat(str(s).replace("Z", "+00:00"))
    except (TypeError, ValueError):
        return None


def rows_to_listings(rows, now=None, rented_days=None):
    """Řádky z databáze -> nabídky pro web. Pronajaté nabídky se po `rented_days` dnech přestanou zobrazovat."""
    now = now or datetime.datetime.now(datetime.timezone.utc)
    rented_days = RENTED_VISIBLE_DAYS if rented_days is None else rented_days
    out = []
    for r in rows:
        l = dict(r.get("data") or {})
        l.update(id=str(r["softreal_id"]), slug=r.get("slug"), status=r.get("state") or "active",
                 photos=r.get("photos") or [], rented_at=r.get("rented_at"))
        if l["status"] not in ORDER:
            continue
        if l["status"] == "rented":
            at = _parse_ts(l["rented_at"])
            if at and (now - at).days >= rented_days:
                continue
        out.append(l)
    return out


def _photo(p):
    p = p if isinstance(p, dict) else {"url": p}
    u = str(p.get("url") or "").strip()
    if not u.startswith("https://"):
        return None
    t = str(p.get("thumb") or "").strip()
    return {"url": u, "thumb": t if t.startswith("https://") else u, "alt": p.get("alt") or ""}


def normalize(items):
    """Zahodí nepoužitelné záznamy (s varováním), ověří typy a seřadí: aktivní, rezervované, pronajaté, uvnitř od nejnovějších."""
    out, seen = [], set()
    for it in items:
        miss = [k for k in REQUIRED if not it.get(k)]
        if miss or str(it["id"]) in seen:
            print(f"VAROVÁNÍ: záznam {it.get('id')!r} přeskočen (chybí: {miss or 'jedinečné ID'})")
            continue
        seen.add(str(it["id"]))
        l = dict(it)
        l["id"] = str(it["id"])
        try:
            rent = int(it.get("rent_czk") or 0)
        except (TypeError, ValueError):
            rent = 0
        l["rent_czk"] = rent if rent > 0 else None          # None = „Cena na dotaz“
        l["status"] = l.get("status") if l.get("status") in ORDER else "active"
        l["slug"] = l.get("slug") or f"{slugify(l['title'])[:60].strip('-')}-{slugify(l['id'])}".strip("-")
        l["photos"] = [p for p in map(_photo, it.get("photos") or []) if p]
        l["features"] = [str(f) for f in (it.get("features") or [])]
        out.append(l)
    out.sort(key=lambda l: l.get("published_at") or "", reverse=True)
    out.sort(key=lambda l: ORDER[l["status"]])                 # stabilní řazení podle stavu
    return out


def load():
    rows = fetch_rows()
    if rows is None:
        print("SUPABASE_URL / SUPABASE_ANON_KEY nenastaveno – nabídky budou prázdné.")
        return []
    return normalize(rows_to_listings(rows))
