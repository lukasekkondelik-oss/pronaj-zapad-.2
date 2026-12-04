#!/usr/bin/env python3
"""Vygeneruje statický web do kořene repozitáře. Spuštění: python3 tools/build.py

Změna domény, kontaktů nebo textů = úprava konstant níže a nové spuštění.
"""
import json, html, pathlib, datetime, os, re, shutil, sys, unicodedata
import softreal
import legal

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "dist"
STATIC = ROOT / "static"
LISTINGS = []     # aktuální nabídky ze Softrealu
REFERENCES = []   # realizované obchody (ručně, data/references.json)
DOMAIN = "https://pronajmyzapad.cz"          # ostrá doména webu (rozhodnuto 2. 12. 2026)
PROJECT = "pronajemzapad"                    # interní identifikátor webu v poptávkách (nesouvisí s doménou, neměnit kvůli stávajícím řádkům v tabulce) (systém bude sdílený s dalšími weby)
GA_ID = os.environ.get("GA_MEASUREMENT_ID", "").strip()                   # volitelná analytika; prázdné = bez analytiky a bez cookie lišty
if GA_ID and not re.fullmatch(r"G-[A-Z0-9]{4,20}", GA_ID):
    print("VAROVÁNÍ: GA_MEASUREMENT_ID nemá platný tvar (G-XXXXXXX), analytika se nezapne."); GA_ID = ""
VERCEL_ANALYTICS = os.environ.get("VERCEL_ANALYTICS", "1") != "0"           # Vercel Web Analytics: bez cookies, bez souhlasové lišty; vypnout VERCEL_ANALYTICS=0
CONSENT_ON = bool(GA_ID)                                                  # lišta se souhlasem se zapíná jen když existuje volitelný nástroj
# ověření vlastnictví webu ve vyhledávačích (volitelné; prázdné = značka se nevypíše)
GOOGLE_VERIFY = os.environ.get("GOOGLE_SITE_VERIFICATION", "").strip()
BING_VERIFY = os.environ.get("BING_SITE_VERIFICATION", "").strip()
SEZNAM_VERIFY = os.environ.get("SEZNAM_SITE_VERIFICATION", "Shb1aekGUj8A5JmtAj42cJGY6CLm4XOq").strip()
TURNSTILE_SITE_KEY = os.environ.get("TURNSTILE_SITE_KEY", "")   # veřejný klíč Cloudflare Turnstile (antispam u formuláře s fotkami)
SUPABASE_URL = os.environ.get("SUPABASE_URL", "").rstrip("/")             # jen pro administraci podkladů (/admin/)
SUPABASE_ANON_KEY = os.environ.get("SUPABASE_ANON_KEY", "")                # veřejný klíč, data chrání pravidla v databázi
MAIN_SITE = "https://alfaestate.cz"
ODHAD_URL = "https://www.odhadnemovitostialfa.cz/"
# Testovací kopie se nesmí indexovat. Při spuštění na ostré doméně nastavit ve Vercelu SITE_INDEXABLE=1 a znovu nasadit.
INDEXABLE = os.environ.get("SITE_INDEXABLE", "").strip() == "1"
ROBOTS_INDEX = "index,follow,max-image-preview:large,max-snippet:-1"
ROBOTS = ROBOTS_INDEX if INDEXABLE else "noindex,nofollow"
TODAY = datetime.date.today().isoformat()

CO = dict(
    name="ALFA ESTATE V&S Partners s.r.o.", ico="10799796", dic="CZ10799796",   # DIČ právnické osoby = CZ + IČO; ověřit v ADIS (adisreg.mfcr.cz)
    street="Majakovského 707/29", zip="360 05", city="Karlovy Vary", district="Rybáře",
    seat="V. Meerwalda 57/8, 360 06 Karlovy Vary – Dvory",
    email="alfaestate@alfaestate.cz",
    phones=[("603 382 392", "+420603382392", "Soňa Petříková"), ("776 686 776", "+420776686776", "Vít Čirik")],
)
E = html.escape

ICON = {
 "check": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m8 12.5 3 3 5-6"/></svg>',
 "doc": '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 3h7l4 4v14H7z"/><path d="M14 3v4h4M10 12h5M10 16h5"/></svg>',
 "cam": '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>',
 "key": '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="15" r="4"/><path d="m11 12 9-9M16 7l3 3M14 9l2 2"/></svg>',
 "home": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 11 9-7 9 7"/><path d="M5 10v10h14V10M10 20v-6h4v6"/></svg>',
 "chat": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16v11H9l-5 4z"/></svg>',
 "pen": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 3h7l4 4v14H7zM14 3v4h4"/></svg>',
 "user": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4-6 8-6s7 2 8 6"/></svg>',
 "image": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="1.5"/><path d="m4 18 5-5 4 4 3-3 4 4"/></svg>',
}
ROOF = '<svg viewBox="0 0 40 40" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 20 20 7l15 13"/><path d="M10 18v15h20V18M17 33V24h6v9"/></svg>'
SKYLINE = '''<svg class="sky" viewBox="0 0 800 260" fill="currentColor" aria-hidden="true"><path d="M0 260V170h40v-30h50v40h30V120l40-30 40 30v60h40V140h60v-50l20-24 20 24v50h50V110h50V70l30-30 30 30v40h40v60h50V130h60v130z"/><path opacity=".6" d="M0 260v-60h60v-20h40v30h50v-40h70v50h60v-30h80v40h60v-60h70v70h80v-50h70v70z"/></svg>'''

# ---------- FAQ (jeden zdroj pro HTML i FAQPage JSON-LD) ----------
FAQ = [
 ("Je zveřejnění inzerátu na portálu opravdu zdarma?",
  "Ano. Vložení a zveřejnění inzerátu je pro majitele zdarma. Doplňkové služby, například profesionální fotografie, zajištění prohlídek nebo příprava nájemní smlouvy, se sjednávají předem a jen podle toho, co skutečně potřebujete."),
 ("Kolik to stojí?",
  "Zveřejnění nabídky je zdarma. Fotografie, prohlídky nebo nájemní smlouvu si můžete přidat a cenu vám řekneme předem, než se do čehokoli pustíme."),  # TODO: doplnit konkrétní ceny nebo provizi, až je klientka sdělí
 ("Musím využít kompletní služby realitní kanceláře?",
  "Ne. Můžete začít pouhým zveřejněním nabídky a ostatní služby si přidat později. Rozsah spolupráce určujete vy."),
 ("Zajistíte také fotografie a text inzerátu?",
  "Ano, pomůžeme s přípravou textu i fotografií, aby nabídka dobře vynikla. Rozsah a případnou cenu doladíme předem, než se do čehokoli pustíme."),
 ("Jaké nemovitosti pronajímáte a ve kterých lokalitách?",
  "Zaměřujeme se na pronájem bytů a domů v Karlovarském kraji, především v Karlových Varech, Chodově, Chebu, Sokolově, Mariánských Lázních a Ostrově. Jiná lokalita nebo typ nemovitosti? Napište nám, rádi se podíváme."),
 ("Co budu potřebovat k zahájení pronájmu?",
  "Stačí základní informace o nemovitosti, vaše kontakty a od kdy je volná. Pro uzavření smlouvy pak typicky potřebujeme doklad o vlastnictví a v případě, že se na vaši nemovitost vztahuje povinnost, také průkaz energetické náročnosti budovy (PENB). Vše vám rádi vysvětlíme."),
 ("Pomůžete mi s nájemní smlouvou?",
  "Ano, pomůžeme s přípravou nájemní smlouvy včetně předávacího protokolu. Smlouvu sestavujeme tak, aby odpovídala platné legislativě a vaší konkrétní situaci."),
 ("Jak vysokou jistotu (kauci) mohu po nájemníkovi chtít?",
  "Podle § 2254 občanského zákoníku může jistota činit nejvýše trojnásobek měsíčního nájemného (bez plateb za služby). Jak ji správně ošetřit ve smlouvě, vám poradíme."),
 ("Jak rychle se ozvete po odeslání formuláře?",
  "Standardně se ozýváme v pracovní dny v době 9:00–17:00. Pokud je vaše věc naléhavá, zavolejte nám přímo na 603 382 392."),
]

PLACES = {
 "karlovy-vary": dict(name="Karlovy Vary", loc="v Karlových Varech", short="Kancelář máme v Rybářích.", sub="Kancelář máme v Rybářích. Čtvrti jako Drahovice, Tuhnice nebo Stará Role známe z praxe.",
   title="Pronájem bytu a domu v Karlových Varech",
   desc="Pronajímáte byt nebo dům v Karlových Varech? Zveřejnění nabídky zdarma, pomoc s fotkami, prohlídkami i nájemní smlouvou. Místní realitní kancelář ALFA ESTATE.",
   intro="Karlovy Vary jsou naší domovskou adresou. Kancelář máme v Rybářích a trh v okolí známe z každodenní praxe. Pomůžeme vám nastavit nájemné, připravit nabídku a najít vhodného nájemníka.",
   body=["Poptávka v lázeňském městě má svá specifika: různé čtvrti (Rybáře, Drahovice, Tuhnice, Doubí, Dvory, Stará Role a další) oslovují odlišné zájemce a podle toho je třeba nemovitost prezentovat. Hned na začátku s vámi proto probereme, komu je váš byt nebo dům nejvíc určen.",
         "Zveřejnění nabídky na portálu je zdarma. Fotografie, prohlídky, komunikaci se zájemci i nájemní smlouvu zajistíme podle domluvy."],
   faq=[("Kde sídlíte v Karlových Varech?", "Naše provozovna je na adrese Majakovského 707/29, 360 05 Karlovy Vary – Rybáře. Po telefonické domluvě se rádi sejdeme osobně.")]),
 "chodov": dict(name="Chodov", loc="v Chodově", sub="Mezi Karlovými Vary a Sokolovem.",
   title="Pronájem bytu a domu v Chodově pro majitele",
   desc="Pronajímáte byt nebo dům v Chodově u Karlových Varů? Nabídku zveřejníme zdarma a pomůžeme s fotografiemi, prohlídkami i nájemní smlouvou. ALFA ESTATE.",
   intro="Chodov leží hned vedle Karlových Varů a pro mnoho nájemníků je přirozenou volbou, když chtějí bydlet blízko velkého města. Pomůžeme vám nabídku nastavit tak, aby oslovila ty správné zájemce.",
   body=["Než nabídku zveřejníme, probereme s vámi, komu je váš byt nebo dům nejvíc určen, a podle toho zvolíme text, fotografie i nájemné.",
         "Zveřejnění nabídky je zdarma. Fotografie, prohlídky, komunikaci se zájemci i nájemní smlouvu zajistíme podle domluvy."],
   faq=[("Pronajímáte i nemovitosti mimo Karlovy Vary?", "Ano, působíme v celém Karlovarském kraji, včetně Chodova. Na prohlídku nemovitosti za vámi přijedeme.")]),
 "cheb": dict(name="Cheb", loc="v Chebu", sub="Město u hranice s Německem.",
   title="Pronájem bytu a domu v Chebu pro majitele",
   desc="Pronajímáte nemovitost v Chebu? Zveřejníme vaši nabídku zdarma a pomůžeme s prohlídkami, texty, fotografiemi i nájemní smlouvou. ALFA ESTATE, Karlovarský kraj.",
   intro="Cheb leží na západním okraji kraje, blízko hranice s Německem. Pomůžeme vám s pronájmem bytu nebo domu tak, abyste se mohli věnovat svým věcem a nabídka za vás pracovala.",
   body=["Každá lokalita má jiné zájemce. Při přípravě inzerátu proto spolu probereme, komu je nemovitost určena, a podle toho zvolíme text, fotografie i nastavení nájemného.",
         "Zveřejnění nabídky je zdarma. Doplňkové služby (fotografie, prohlídky, smlouva) sjednáváme předem a podle vašich potřeb."],
   faq=[("Působíte i mimo Karlovy Vary?", "Ano, pronájmy zajišťujeme v celém Karlovarském kraji, včetně Chebu. Na prohlídku nemovitosti za vámi přijedeme.")]),
 "sokolov": dict(name="Sokolov", loc="v Sokolově", sub="Mezi Karlovými Vary a Chebem.",
   title="Pronájem bytu a domu v Sokolově pro majitele",
   desc="Pronajímáte byt nebo dům v Sokolově? Nabídku zveřejníme zdarma, pomůžeme s prohlídkami, fotografiemi i nájemní smlouvou. ALFA ESTATE, Karlovarský kraj.",
   intro="Sokolov je jedním z největších měst kraje a často se tu pronajímá nemovitost zaměstnancům z okolních firem i místním rodinám. Pomůžeme vám najít nájemníka, který odpovídá vašim představám.",
   body=["Při přípravě nabídky společně určíme, komu je byt nebo dům nejvíc určen, a podle toho nastavíme prezentaci i cenu. Realistické nájemné je základ rychlé a bezproblémové spolupráce.",
         "Zveřejnění nabídky je zdarma. Prohlídky, komunikaci se zájemci i smlouvu můžeme převzít, pokud si to přejete."],
   faq=[("Přijedete se na nemovitost podívat osobně?", "Ano. Nemovitost si prohlédneme, nafotíme a společně doladíme, jak ji nabídnout.")]),
 "marianske-lazne": dict(name="Mariánské Lázně", loc="v Mariánských Lázních", sub="Lázeňské město na západě kraje.",
   title="Pronájem bytu a domu v Mariánských Lázních",
   desc="Pronajímáte nemovitost v Mariánských Lázních? Zveřejnění zdarma, pomoc s fotkami, prohlídkami a nájemní smlouvou. Regionální portál ALFA ESTATE.",
   intro="Mariánské Lázně mají specifický trh: lázeňský charakter města přitahuje různé typy nájemníků. Pomůžeme vám nabídku nastavit tak, aby oslovila ty správné.",
   body=["Než nabídku zveřejníme, probereme s vámi, zda je pro vaši nemovitost nejvhodnější dlouhodobý pronájem, a nastavíme podmínky tak, aby vám vyhovovaly.",
         "Zveřejnění nabídky je zdarma. Fotografie, prohlídky i nájemní smlouvu zajistíme podle domluvy."],
   faq=[("Zajišťujete i krátkodobé pronájmy?", "Zaměřujeme se především na dlouhodobý pronájem bydlení. Pokud uvažujete o jiném řešení, napište nám a probereme možnosti individuálně.")]),
 "ostrov": dict(name="Ostrov", loc="v Ostrově", sub="Nedaleko Karlových Varů.",
   title="Pronájem bytu a domu v Ostrově pro majitele",
   desc="Pronajímáte byt nebo dům v Ostrově u Karlových Varů? Nabídku zveřejníme zdarma a pomůžeme s prohlídkami i nájemní smlouvou. ALFA ESTATE.",
   intro="Ostrov leží nedaleko Karlových Varů a pro mnoho nájemníků je vyhledávanou alternativou k bydlení přímo ve velkém městě. Pomůžeme vám dobře nabídku zacílit.",
   body=["Při přípravě nabídky vyzdvihneme to, co je pro nájemníky důležité: dostupnost, vybavení, dispozici i okolí. Vše probereme s vámi předem.",
         "Zveřejnění nabídky je zdarma. Doplňkové služby sjednáváme jen podle vašich potřeb."],
   faq=[("Jak dlouho trvá, než nabídku zveřejníte?", "Jakmile máme základní informace a podklady, zveřejnění připravíme co nejdříve. Konkrétní termín vám sdělíme při prvním kontaktu.")]),
}

def url(path): return DOMAIN + path

LAW_2254 = "https://www.zakonyprolidi.cz/cs/2012-89#p2254"
def faq_html(items):
    def ans(a):
        return E(a).replace("§ 2254 občanského zákoníku", f'<a href="{LAW_2254}" target="_blank" rel="noopener">§ 2254 občanského zákoníku</a>')
    return "".join(f"<details><summary>{E(q)}</summary><p>{ans(a)}</p></details>" for q, a in items)

def form_html(idp="f", place=None):
    opts = lambda xs: "".join(f'<option>{E(x)}</option>' for x in xs)
    city = place["name"] if place else ""
    O_TYP, O_DISP, O_POMOC = opts(["Byt","Rodinný dům","Chata / rekreační objekt","Komerční prostor","Jiné"]), opts(["Garsonka","1+kk","1+1","2+kk","2+1","3+kk","3+1","4+kk a větší","Jiná"]), opts(["Jen zveřejnění nabídky","Zveřejnění + fotografie a text","Prohlídky a komunikace se zájemci","Nájemní smlouva","Kompletní servis","Zatím nevím, poraďte mi"])
    captcha = f'<div class="cf-turnstile" data-sitekey="{E(TURNSTILE_SITE_KEY)}" data-action="podklady" data-language="cs" data-appearance="interaction-only"></div>' if TURNSTILE_SITE_KEY else ""
    return f'''<form class="form" data-podklady id="{idp}-form" novalidate>
<p class="stepno" data-stepno aria-live="polite">Krok <b>1</b> ze 2</p>
<fieldset data-step="1">
<legend>Moje nemovitost</legend>
<div class="row"><div><label for="{idp}-typ">Typ nemovitosti</label><select id="{idp}-typ" name="typ" required><option value="">Vyberte typ</option>{O_TYP}</select></div>
<div><label for="{idp}-mesto">Město / obec</label><input id="{idp}-mesto" name="mesto" value="{E(city)}" placeholder="Např. Karlovy Vary" required autocomplete="address-level2"></div></div>
<div class="row"><div><label for="{idp}-jmeno">Jméno a příjmení</label><input id="{idp}-jmeno" name="jmeno" placeholder="Vaše jméno" required autocomplete="name"></div>
<div><label for="{idp}-tel">Telefon</label><input id="{idp}-tel" name="telefon" type="tel" placeholder="Např. 603 382 392" required autocomplete="tel"></div></div>
<button class="btn" type="button" data-next>Pokračovat →</button>
</fieldset>
<fieldset data-step="2" hidden>
<legend>Víc o nemovitosti <span class="opt">(vše nepovinné)</span></legend>
<div class="row"><div><label for="{idp}-disp">Dispozice</label><select id="{idp}-disp" name="dispozice"><option value="">Vyberte dispozici</option>{O_DISP}</select></div>
<div><label for="{idp}-plocha">Plocha (m²)</label><input id="{idp}-plocha" name="plocha" inputmode="numeric" placeholder="Např. 60"></div></div>
<div class="row"><div><label for="{idp}-najem">Požadované nájemné (Kč/měs.)</label><input id="{idp}-najem" name="najemne" inputmode="numeric" placeholder="Např. 15 000"></div>
<div><label for="{idp}-od">K dispozici od</label><input id="{idp}-od" name="od" type="date"></div></div>
<div class="row one"><div><label for="{idp}-popis">Krátký popis nemovitosti</label><textarea id="{idp}-popis" name="popis" placeholder="Stav, vybavení, co je v okolí…"></textarea></div></div>
<div class="row"><div><label for="{idp}-pomoc">O jakou pomoc máte zájem?</label><select id="{idp}-pomoc" name="pomoc"><option value="">Vyberte možnost</option>{O_POMOC}</select></div>
<div><label for="{idp}-email">E-mail</label><input id="{idp}-email" name="email" type="email" placeholder="Pošleme vám potvrzení" autocomplete="email"></div></div>
<div class="row one"><div><label for="{idp}-fotky">Fotografie (až 12)</label><input id="{idp}-fotky" type="file" accept="image/*" multiple data-fotky>
<p class="hint">Přidejte fotky přímo z telefonu. Před odesláním se automaticky zmenší a uvidí je jen makléř.</p><div class="pgrid" data-prev></div></div></div>
<div class="hp" aria-hidden="true"><label>Web<input name="web" tabindex="-1" autocomplete="off"></label></div>
<label class="consent"><input type="checkbox" name="souhlas" required> <span>Přečetl(a) jsem si <a href="/ochrana-osobnich-udaju/">zásady ochrany osobních údajů</a>. Beru na vědomí, že mé údaje a fotografie budou zpracovány za účelem vyřízení mé nabídky.</span></label>
{captcha}
<div class="actions"><button class="btn ghost-dark" type="button" data-back>← Zpět</button><button class="btn" type="submit">Odeslat nabídku →</button></div>
<p class="hint">Nic z tohoto kroku nemusíte vyplňovat, stačí zaškrtnout souhlas a odeslat. Ozveme se v pracovní dny mezi 9 a 17 hodinou.</p>
</fieldset>
<p class="msg" role="status" aria-live="polite"></p>
</form>'''

def header(active=""):
    return f'''<a class="skip" href="#obsah">Přeskočit na obsah</a>
<div class="topbar">Zajímá vás jen odhad ceny nemovitosti? <a href="{ODHAD_URL}" target="_blank" rel="noopener">Zjistěte ho zde →</a></div>
<header class="hdr"><div class="wrap">
<a class="brand" href="/"><img class="brand-logo" src="/assets/logo-alfa-light.png" alt="ALFA ESTATE V&amp;S Partners" width="125" height="44"><span class="brand-t"><b>Pronájmy Západ</b><small>Karlovarský kraj</small></span></a>
<button class="burger" aria-expanded="false" aria-controls="nav">Menu</button>
<nav class="nav" id="nav" aria-label="Hlavní navigace">
<a href="/nabidky/">Nabídky</a><a href="/#jak-to-funguje">Pro majitele</a><a href="/#lokality">Lokality</a><a href="/o-nas/">O nás</a><a href="/#faq">Časté dotazy</a>
<a class="btn sm" href="/#formular">Vložit nabídku zdarma</a></nav></div></header>'''

def footer():
    ph = "".join(f'<li><a href="tel:{t}">{n}</a><br><small>{w}</small></li>' for n, t, w in CO["phones"])
    pl = "".join(f'<li><a href="/pronajem-{s}/">Pronájem {E(p["name"])}</a></li>' for s, p in PLACES.items())
    return f'''<footer class="ftr"><div class="wrap">
<div class="cols">
<div><a class="brand brand-plain" href="/"><span class="brand-t"><b>Pronájmy Západ</b><small>Karlovarský kraj</small></span></a>
<a class="ftr-logo" href="{MAIN_SITE}" rel="noopener" aria-label="ALFA ESTATE V&amp;S Partners, hlavní web"><img src="/assets/logo-alfa-light.png" alt="ALFA ESTATE V&amp;S Partners" width="180" height="63" loading="lazy"></a>
<p style="margin-top:18px">Regionální portál pronájmů pro majitele nemovitostí. Provozuje realitní kancelář <a href="{MAIN_SITE}" rel="noopener">ALFA ESTATE V&amp;S Partners</a>, certifikovanou realitní kancelář v Karlových Varech. Člen Realitní komory ČR.</p></div>
<div><h3>Lokality</h3><ul><li><a href="/nabidky/">Aktuální nabídky</a></li>{pl}<li><a href="/o-nas/">O nás</a></li></ul></div>
<div><h3>Kontakt</h3><ul>
<li>{E(CO["street"])}, {E(CO["district"])}<br>{CO["zip"]} {CO["city"]}</li>{ph}
<li><a href="mailto:{CO["email"]}">{CO["email"]}</a></li><li>IČO: {CO["ico"]}<br>DIČ: {CO["dic"]}</li></ul></div>
<div><h3>Otevírací doba</h3><ul><li>Po – Pá: 9:00 – 17:00</li><li>Sobota: dle dohody</li><li>Neděle: zavřeno</li>
<li><a class="btn sm" href="/#formular" style="color:var(--navy);margin-top:8px">Nabídnout nemovitost</a></li>
<li><a href="{MAIN_SITE}" rel="noopener">Hlavní web ALFA ESTATE →</a></li>
<li><a href="{ODHAD_URL}" target="_blank" rel="noopener">Potřebujete odhad ceny? → odhadnemovitostialfa.cz</a></li></ul>
<h3 class="soc-h">Sledujte nás</h3>
<a class="soc" href="https://www.instagram.com/alfaestate_vs_partners/" target="_blank" rel="noopener" aria-label="Instagram @alfaestate_vs_partners (ALFA ESTATE)"><span class="soc-ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="3.5" width="17" height="17" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.2" cy="6.8" r=".6" fill="currentColor"/></svg></span><span class="soc-t"><b>Instagram</b><small>@alfaestate_vs_partners</small></span></a></div>
</div>
<div class="legal"><span>© {datetime.date.today().year} {E(CO["name"])} · IČO {CO["ico"]} · DIČ {CO["dic"]} · Sídlo: {E(CO["seat"])}</span>
<span><a href="/ochrana-osobnich-udaju/">Ochrana osobních údajů</a> · <a href="/cookies/">Cookies</a>{' · <a href="#" data-cookie-settings>Nastavení cookies</a>' if CONSENT_ON else ''} · <a href="{MAIN_SITE}" rel="noopener">alfaestate.cz</a></span></div>
</div></footer><script src="/assets/main.js" defer></script>'''

ORG = {
 "@type": ["RealEstateAgent", "LocalBusiness"], "@id": DOMAIN + "/#org",
 "name": "ALFA ESTATE V&S Partners s.r.o.", "alternateName": "Pronájmy Západ",
 "url": MAIN_SITE + "/", "logo": DOMAIN + "/assets/logo-alfa-dark.png",
 "taxID": CO["ico"], "vatID": CO["dic"],
 "telephone": "+420603382392", "email": CO["email"],
 "address": {"@type": "PostalAddress", "streetAddress": CO["street"], "addressLocality": "Karlovy Vary", "postalCode": "36005", "addressRegion": "Karlovarský kraj", "addressCountry": "CZ"},
 "openingHoursSpecification": [{"@type": "OpeningHoursSpecification", "dayOfWeek": ["Monday","Tuesday","Wednesday","Thursday","Friday"], "opens": "09:00", "closes": "17:00"}],
 "areaServed": [{"@type": "AdministrativeArea", "name": "Karlovarský kraj"}],
 "sameAs": ["https://www.instagram.com/alfaestate_vs_partners/"],
 "memberOf": {"@type": "Organization", "name": "Realitní komora České republiky"},
 "contactPoint": [{"@type": "ContactPoint", "telephone": "+420603382392", "contactType": "customer service", "areaServed": "CZ", "availableLanguage": "cs"}],
 "employee": [{"@type": "Person", "name": "Soňa Petříková", "jobTitle": "Certifikovaná realitní makléřka", "telephone": "+420603382392"}, {"@type": "Person", "name": "Vít Čirik", "jobTitle": "Realitní makléř a stavební specialista", "telephone": "+420776686776"}],
}
ORG = {k: v for k, v in ORG.items() if v is not None}

def service(path, name, area):
    return {"@type": "Service", "@id": url(path) + "#service", "name": name, "serviceType": "Zprostředkování pronájmu nemovitostí pro majitele",
            "provider": {"@id": DOMAIN + "/#org"}, "areaServed": area,
            "offers": {"@type": "Offer", "description": "Zveřejnění nabídky pro majitele zdarma, doplňkové služby dle dohody.", "price": "0", "priceCurrency": "CZK"}}

def page(path, title, desc, body, graph, og_title=None):
    ld = json.dumps({"@context": "https://schema.org", "@graph": graph}, ensure_ascii=False, indent=1)
    has_form = "data-podklady" in body or "data-zajemce" in body
    podklady_js = '<script src="/assets/podklady.js" defer></script>' if has_form else ""
    consent_js = ('<script>window.PZ_CONSENT_CFG=' + json.dumps({"ga": GA_ID}) + ';</script><script src="/assets/consent.js" defer></script>') if CONSENT_ON else ""
    va_js = '<script>window.va=window.va||function(){(window.vaq=window.vaq||[]).push(arguments);};</script><script defer src="/_vercel/insights/script.js"></script>' if VERCEL_ANALYTICS else ""
    consent_js += va_js
    turnstile_js = '<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>' if (has_form and TURNSTILE_SITE_KEY) else ""
    verify = "".join(f'<meta name="{n}" content="{E(v)}">' for n, v in (("google-site-verification", GOOGLE_VERIFY), ("msvalidate.01", BING_VERIFY), ("seznam-wmt", SEZNAM_VERIFY)) if v)
    if "data-zajemce" in body:
        cta = '<a class="btn" href="#zajem">Mám zájem</a>'
    elif "data-podklady" in body:
        cta = '<a class="btn" href="#formular">Vložit nabídku</a>'
    else:
        cta = '<a class="btn" href="/#formular">Vložit nabídku</a>'
    mobar = f'<div class="mobar" role="region" aria-label="Rychlý kontakt"><a class="btn ghost" href="tel:{CO["phones"][0][1]}">Zavolat</a>{cta}</div>'
    return f'''<!doctype html>
<html lang="cs"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{E(title)}</title>
<meta name="description" content="{E(desc)}">
<link rel="canonical" href="{url(path)}">
<meta name="robots" content="{ROBOTS}">
<meta name="theme-color" content="#0f1a2a">{verify}
<link rel="icon" href="/assets/favicon.svg" type="image/svg+xml">
<meta property="og:type" content="website"><meta property="og:locale" content="cs_CZ">
<meta property="og:site_name" content="Pronájmy Západ"><meta property="og:title" content="{E(og_title or title)}">
<meta property="og:description" content="{E(desc)}"><meta property="og:url" content="{url(path)}">
<meta property="og:image" content="{DOMAIN}/assets/og.png"><meta name="twitter:card" content="summary_large_image">
<link rel="stylesheet" href="/assets/style.css">
<script type="application/ld+json">{ld}</script>
{turnstile_js}</head><body>
{header()}
<main id="obsah">{body}</main>
{footer()}
{mobar}{podklady_js}{consent_js}</body></html>'''

import hashlib
def _ver(m):
    f = STATIC / m.group(2).lstrip("/")
    if not f.is_file():
        return m.group(0)
    return f'{m.group(1)}{m.group(2)}?v={hashlib.sha1(f.read_bytes()).hexdigest()[:8]}{m.group(3)}'

def bust(html_):
    """Přidá k /assets/... odkazům otisk obsahu, aby po nasazení prohlížeč nikdy nepoužil starou zapamatovanou verzi."""
    return re.sub(r'((?:src|href|poster)=")(/assets/[\w./-]+)(")', _ver, html_)

def write(path, content):
    content = re.sub(r'<!-- TODO[^>]*-->\n?', '', content)   # interní poznámky se do veřejného HTML nedostávají
    content = bust(content)
    p = OUT / path.strip("/") / "index.html" if path != "/" else OUT / "index.html"
    p.parent.mkdir(parents=True, exist_ok=True); p.write_text(content, encoding="utf-8")

# ---------- HOMEPAGE ----------
def place_img(slug):
    f = STATIC / "assets" / "places" / f"{slug}.jpg"
    return f"/assets/places/{slug}.jpg" if f.is_file() else ""

def place_tiles(skip=None):
    out = ""
    for i, (sl, p) in enumerate(PLACES.items()):
        if sl == skip:
            continue
        img = place_img(sl)
        st = f' style="--img:url({img})"' if img else ""
        cls = "ptile big" if (i == 0 and skip is None) else "ptile"
        out += f'<a class="{cls} t{i}{" hasimg" if img else ""}" href="/pronajem-{sl}/"{st}><span class="pt-in"><b>{E(p["name"])}</b><small>{E(p["sub"] if cls.startswith("ptile big") else p.get("short", p["sub"]))}</small></span></a>'
    return out

def home():
    # Čísla (16+ let, 550+ prodaných, 900+ pronájmů, 1 200+ klientů) jsou oficiální údaje kanceláře; TODO: doplnit rok vzniku kanceláře
    body = f'''
<section class="hero hero-video dark" aria-labelledby="h1"><video class="hero-bg" muted loop playsinline preload="none" poster="/assets/video/hero-poster.jpg" aria-hidden="true" tabindex="-1" disablepictureinpicture data-webm="/assets/video/hero.webm" data-mp4="/assets/video/hero.mp4"></video><div class="hero-shade" aria-hidden="true"></div><div class="wrap">
<span class="eyebrow">Pronájmy Západ · ALFA ESTATE, Karlovy Vary</span>
<h1 id="h1">Pronajměte byt nebo dům v Karlovarském kraji. Zbytek vyřídíme my.</h1>
<p class="lead">Zveřejnění nabídky je zdarma. Fotky, prohlídky a nájemní smlouvu si přidáte, když je budete chtít, a cenu vám řekneme předem.</p>
<div class="cta"><a class="btn" href="#formular">Vložit nemovitost</a><a class="btn ghost" href="tel:+420603382392">Zavolejte nám: 603 382 392</a></div>
</div></section>
<div class="proof"><div class="wrap"><dl>
<div><dt>16+ let</dt><dd>praxe v Karlovarském kraji</dd></div>
<div><dt>900+</dt><dd>realizovaných pronájmů</dd></div>
<div><dt>RK ČR</dt><dd>člen Realitní komory České republiky</dd></div></dl></div></div>

<section id="pro-majitele" class="owners"><div class="wrap owners-grid">
<figure class="ofig"><img src="/assets/video/hero-poster.jpg" alt="Rodinný dům s osvětleným vstupem a zahradou" width="1280" height="720" loading="lazy"></figure>
<div><span class="eyebrow">Pro majitele</span><h2>Co za vás uděláme</h2>
<p class="intro">Vy řeknete, jaký byt máte a od kdy je volný. My z toho uděláme inzerát, který si lidé přečtou, a vyřídíme to, co vám zabírá nejvíc času.</p>
<ul class="rules">
<li><b>Inzerát.</b> Zveřejníme ho zdarma, stačí vyplnit formulář.</li>
<li><b>Nájemné.</b> Pomůžeme určit částku podle toho, za kolik se podobné byty ve vaší čtvrti opravdu pronajímají.</li>
<li><b>Fotky a popis.</b> Nafotíme byt a napíšeme text, který neslibuje víc, než byt nabízí.</li>
<li><b>Zájemci.</b> Telefonáty a prohlídky vyřídíme my.</li>
<li><b>Smlouva.</b> Připravíme nájemní smlouvu a předávací protokol.</li></ul>
<!-- TODO: doplnit od kolika Kč, případně provizi, až klientka sdělí cenovou politiku -->
<p class="fine">Zdarma je zveřejnění. Všechno ostatní si domluvíme předem, i s cenou.</p>
<a class="btn" href="#formular">Vložit nemovitost</a></div></div></section>

<section class="alt" id="jak-to-funguje"><div class="wrap"><div class="tl-head"><span class="eyebrow">Jak to probíhá</span><h2>Čtyři kroky. Většinu práce uděláme my.</h2></div>
<ol class="timeline">
<li><span class="who">Vy</span><b>Vyplníte formulář</b><p>Pár údajů o nemovitosti, vyjde to na pár minut.</p></li>
<li><span class="who">My</span><b>Zavoláme vám</b><p>Ozveme se v pracovní dny mezi 9 a 17 hodinou. Probereme detaily, nájem a s čím chcete pomoct.</p></li>
<li><span class="who">My</span><b>Připravíme a zveřejníme inzerát</b><p>Fotky, text a zveřejnění.</p></li>
<li><span class="who">Spolu</span><b>Hledáme nájemníka</b><p>Voláme se zájemci, ukazujeme byt a ke smlouvě vás dovedeme, podle toho, co si domluvíme.</p></li></ol>
<p class="tl-cta"><a class="btn" href="#formular">Vložit nemovitost</a></p></div></section>

{about_teaser()}
{latest_block()}
{realized_block()}
<section id="lokality" class="places-sec"><div class="wrap">
<div class="head"><div><span class="eyebrow">Lokality</span><h2>Kde pronajímáme</h2></div><p>Působíme v celém Karlovarském kraji. Nejlépe známe Karlovy Vary, tam máme kancelář.</p></div>
<div class="ptiles">{place_tiles()}</div></div></section>

<section class="formsec" id="formular"><div class="wrap fgrid">
<div><span class="eyebrow">Formulář</span><h2>Vložte nemovitost</h2>
<p style="color:var(--muted)">Stačí pár údajů. Ostatní doladíme po telefonu.</p>
<ul class="contact-lines">
{"".join(f'<li><a href="tel:{t}">{n}</a><small>{w}</small></li>' for n,t,w in CO["phones"])}
<li><a href="mailto:{CO["email"]}">{CO["email"]}</a></li>
<li><small>{CO["street"]}, {CO["zip"]} {CO["city"]} – {CO["district"]}<br>Po – Pá 9:00 – 17:00</small></li></ul></div>
{form_html("h")}</div></section>

<section id="faq"><div class="wrap faq">
<div><span class="eyebrow">Časté dotazy</span><h2>Na co se majitelé ptají?</h2></div>
<div>{faq_html(FAQ)}</div></div></section>'''
    graph = [ORG,
      {"@type": "WebSite", "@id": DOMAIN + "/#website", "url": DOMAIN + "/", "name": "Pronájmy Západ", "inLanguage": "cs", "publisher": {"@id": DOMAIN + "/#org"}},
      {"@type": "WebPage", "@id": DOMAIN + "/#webpage", "url": DOMAIN + "/", "name": "Pronájmy Západ – pronájem nemovitostí v Karlovarském kraji pro majitele", "isPartOf": {"@id": DOMAIN + "/#website"}, "about": {"@id": DOMAIN + "/#org"}, "inLanguage": "cs", "dateModified": TODAY},
      service("/", "Pronájem nemovitostí pro majitele v Karlovarském kraji", {"@type": "AdministrativeArea", "name": "Karlovarský kraj"}),
      {"@type": "FAQPage", "mainEntity": [{"@type": "Question", "name": q, "acceptedAnswer": {"@type": "Answer", "text": a}} for q, a in FAQ]}]
    write("/", page("/", "Pronájem nemovitostí v Karlovarském kraji | Pronájmy Západ",
        "Pronajímáte byt nebo dům v Karlovarském kraji? Zveřejnění nabídky zdarma, pomoc s fotkami, prohlídkami i nájemní smlouvou. Provozuje realitní kancelář ALFA ESTATE.", body, graph))


# ---------- O NÁS ----------
VAL_ICON = {
 "hands": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 11l4-4 4 2 3-2 3 3 4-1"/><path d="M3 11v5l5 4 3-1 2 1 4-3 3-2v-4"/><path d="M8 15l3 2"/></svg>',
 "shield": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="m9 12 2 2 4-4"/></svg>',
 "person": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4-6 8-6s7 2 8 6"/></svg>',
 "star": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/></svg>',
 "medal": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="15" r="5"/><path d="M8.5 11 6 3h5l1 4m3.5 4L18 3h-5"/></svg>',
}
TEAM = [
 dict(key="sona", name="Soňa Petříková", role="Certifikovaná realitní makléřka", img="/assets/team/sona.jpg", size=(506, 582), tel="+420603382392", tel_h="603 382 392",
      bio=["V oboru je více než 16 let a pracuje na trhu v Karlovarském kraji. Podílela se na prodeji více než 550 nemovitostí a na realizaci více než 900 pronájmů.",
           "Domluví se německy a anglicky, takže pomůže i majitelům a nájemníkům ze zahraničí."]),   # TODO: doplnit od Soni zaměření, odkud je a jednu konkrétní zkušenost
 dict(key="vit", name="Vít Čirik", role="Realitní makléř a stavební specialista", img="/assets/team/vit.jpg", size=(512, 588), tel="+420776686776", tel_h="776 686 776",
      bio=["Specializuje se na rekonstrukce, investice a výstavbu rodinných domů na klíč. Má za sebou více než 50 realizací staveb a ve společnosti je má na starosti.",
           "Každodenně sleduje realitní trh a hledá příležitosti, které přinášejí hodnotu klientům."]),   # TODO: doplnit od Víta zaměření a jednu konkrétní zkušenost
]
STATS = [("16+", "let zkušeností"), ("550+", "prodaných nemovitostí"), ("900+", "realizovaných pronájmů"), ("1 200+", "spokojených klientů")]

def team_cards_mini():
    out = ""
    for t in TEAM:
        w, h = t["size"]
        out += (f'<div class="mini"><a href="/o-nas/#{t["key"]}"><img src="{t["img"]}" alt="{E(t["name"])}, {E(t["role"].lower())}" width="{w}" height="{h}" loading="lazy"></a>'
                f'<b>{E(t["name"])}</b><small>{E(t["role"])}</small><a class="mtel" href="tel:{t["tel"]}">{t["tel_h"]}</a></div>')
    return out

def about_teaser():
    return f"""<section id="tym"><div class="wrap split">
<div><span class="eyebrow">Lidé</span><h2>Soňa a Vít</h2>
<p style="color:var(--muted)">Soňa Petříková se věnuje pronájmům a prodeji nemovitostí, domluví se německy a anglicky. Vít Čirik má na starosti rekonstrukce, investice a výstavbu domů na klíč. Se zájmem o pronájem se můžete obrátit na kteréhokoli z nich.</p>
<!-- TODO: doplnit od makléřů zaměření a jednu skutečnou zkušenost; doplnit nestudiovou fotku (kancelář, při prohlídce) -->
<a class="btn" href="/o-nas/">Více o nás</a></div>
<div class="minis">{team_cards_mini()}</div></div></section>

"""

def about_page():
    path = "/o-nas/"
    stats = "".join(f'<div><b>{n}</b><span>{l}</span></div>' for n, l in STATS)
    people = ""
    for k, t in enumerate(TEAM):
        w, h = t["size"]
        bio = "".join(f"<p>{E(x)}</p>" for x in t["bio"])
        people += f"""<article class="person{' rev' if k % 2 else ''}" id="{t['key']}">
<figure class="phframe"><img src="{t['img']}" alt="{E(t['name'])}, {E(t['role'].lower())}" width="{w}" height="{h}" loading="lazy"></figure>
<div><span class="eyebrow">{E(t['role'])}</span><h3>{E(t['name'])}</h3>{bio}
<p class="pcontact"><a href="tel:{t['tel']}">{t['tel_h']}</a> · <a href="mailto:{CO['email']}">{CO['email']}</a></p></div></article>"""
    body = f"""
<section class="about-hero" id="kancelar"><div class="wrap split">
<figure class="phframe wide"><img src="/assets/team/tym.jpg" alt="Soňa Petříková a Vít Čirik, realitní makléři ALFA ESTATE" width="776" height="446"></figure>
<div><span class="eyebrow">O nás</span><h1>Realitní kancelář z Karlových Varů</h1>
<p>Pronájmy Západ provozuje ALFA ESTATE V&amp;S Partners. Kancelář máme v Rybářích a realitám se v Karlovarském kraji věnujeme více než 16 let. Jsme certifikovaná realitní kancelář a členové Realitní komory České republiky.</p>
<!-- TODO: doplnit jednu skutečnou větu od Soni nebo Víta z praxe (např. nejčastější chyba majitelů), jen se souhlasem makléřů -->
<h2 class="mini-h">Jak pracujeme</h2>
<p>Cenu i rozsah služeb říkáme předem. Smlouvy a předávací protokoly připravujeme sami, k dispozici je i právní servis včetně advokátní úschovy.</p>
<p><a href="{MAIN_SITE}" rel="noopener">Hlavní web ALFA ESTATE na alfaestate.cz →</a></p></div></div></section>

<section class="statband" id="cisla"><div class="wrap"><div class="stats">{stats}</div></div></section>

<section class="alt" id="tym"><div class="wrap">
<div class="tl-head"><span class="eyebrow">Lidé</span><h2>Soňa a Vít</h2></div>
{people}</div></section>

<section class="dark ctaband" id="konzultace"><div class="wrap">
<div><span class="eyebrow">Kontakt</span><h2>Zavolejte nebo napište</h2>
<p>Řekněte nám, jakou nemovitost chcete pronajmout. Ozveme se v pracovní dny mezi 9 a 17 hodinou.</p></div>
<div class="cta"><a class="btn" href="/#formular">Vložit nemovitost</a><a class="btn ghost" href="tel:{CO['phones'][0][1]}">{CO['phones'][0][0]}</a></div></div></section>"""
    persons = [{"@type": "Person", "@id": f"{DOMAIN}/o-nas/#{t['key']}", "name": t["name"], "jobTitle": t["role"], "telephone": t["tel"], "image": DOMAIN + t["img"], "worksFor": {"@id": DOMAIN + "/#org"}, "url": url(path) + "#" + t["key"]} for t in TEAM]
    graph = [ORG, *persons, {"@type": "AboutPage", "@id": url(path) + "#webpage", "url": url(path), "name": "O nás: ALFA ESTATE, provozovatel Pronájmů Západ", "inLanguage": "cs", "about": {"@id": DOMAIN + "/#org"}, "isPartOf": {"@id": DOMAIN + "/#website"}},
             {"@type": "BreadcrumbList", "itemListElement": [{"@type": "ListItem", "position": 1, "name": "Pronájmy Západ", "item": DOMAIN + "/"}, {"@type": "ListItem", "position": 2, "name": "O nás", "item": url(path)}]}]
    write(path, page(path, "O nás: realitní kancelář z Karlových Varů | Pronájmy Západ",
        "Pronájmy Západ provozuje realitní kancelář ALFA ESTATE z Karlových Varů. Makléři Soňa Petříková a Vít Čirik, více než 16 let praxe v Karlovarském kraji.", body, graph))

# ---------- MĚSTA ----------
def place_pages():
    for s, p in PLACES.items():
        path = f"/pronajem-{s}/"
        others = place_tiles(skip=s)
        faq = [FAQ[0], FAQ[1]] + p["faq"]
        body = f'''
<section class="hero dark{" hero-photo" if place_img(s) else ""}" style="padding:64px 0 72px{";--img:url(" + place_img(s) + ")" if place_img(s) else ""}">{"" if place_img(s) else SKYLINE}<div class="wrap">
<p class="crumbs"><a href="/">Pronájmy Západ</a> › Pronájem {E(p["name"])}</p>
<h1 style="font-size:clamp(2rem,4.4vw,3.2rem);max-width:20ch">Pronájem nemovitosti {E(p["loc"])}</h1>
<p class="lead">{E(p["intro"])}</p>
<div class="cta"><a class="btn" href="/#formular">Vložit nemovitost</a><a class="btn ghost" href="tel:+420603382392">Zavolat 603 382 392</a></div></div></section>
<section><div class="wrap"><div class="prose"><h2>Pronájem {E(p["loc"])}</h2>
{"".join(f"<p>{E(x)}</p>" for x in p["body"][:1])}
<!-- TODO: doplnit od makléřů kdo tu typicky hledá, orientační nájmy podle dispozice a místní zvláštnosti (nevymýšlet) -->
</div></div></section>
{city_block(p["name"])}
<section class="citycta"><div class="wrap"><div><h2>Máte byt nebo dům {E(p["loc"])}?</h2><p>Zveřejnění nabídky je zdarma, ostatní služby si domluvíme předem. Ozveme se v pracovní dny mezi 9 a 17 hodinou.</p></div>
<div class="cta"><a class="btn" href="/#formular">Vložit nemovitost</a><a class="btn ghost-dark" href="tel:+420603382392">Zavolat 603 382 392</a></div></div></section>
<section class="alt"><div class="wrap"><h2>Časté dotazy</h2><div class="prose" style="max-width:820px">{faq_html(faq)}</div></div></section>
<section><div class="wrap"><h2>Další lokality</h2><div class="ptiles more">{others}</div></div></section>'''
        area = {"@type": "City", "name": p["name"]}
        graph = [ORG,
          {"@type": "WebPage", "@id": url(path) + "#webpage", "url": url(path), "name": p["title"], "isPartOf": {"@id": DOMAIN + "/#website"}, "inLanguage": "cs", "dateModified": TODAY},
          {"@type": "BreadcrumbList", "itemListElement": [{"@type": "ListItem", "position": 1, "name": "Pronájmy Západ", "item": DOMAIN + "/"}, {"@type": "ListItem", "position": 2, "name": f"Pronájem {p['name']}", "item": url(path)}]},
          service(path, f"Pronájem nemovitostí {p['loc']} pro majitele", area),
          {"@type": "FAQPage", "mainEntity": [{"@type": "Question", "name": q, "acceptedAnswer": {"@type": "Answer", "text": a}} for q, a in faq]}]
        write(path, page(path, p["title"] + " | Pronájmy Západ", p["desc"], body, graph))

def privacy():
    path = "/ochrana-osobnich-udaju/"
    graph = [ORG, {"@type": "WebPage", "@id": url(path) + "#webpage", "url": url(path), "name": "Ochrana osobních údajů", "inLanguage": "cs"}]
    html_ = page(path, "Ochrana osobních údajů | Pronájmy Západ", "Informace o zpracování osobních údajů na webu Pronájmy Západ.", legal.privacy_html(CO, E), graph)
    write(path, html_.replace('content="' + ROBOTS + '"', 'content="noindex,follow"'))

def cookies_page():
    path = "/cookies/"
    graph = [ORG, {"@type": "WebPage", "@id": url(path) + "#webpage", "url": url(path), "name": "Zásady používání cookies", "inLanguage": "cs"}]
    html_ = page(path, "Zásady používání cookies | Pronájmy Západ", "Jaké cookies používá web Pronájmy Západ a jak je spravovat.", legal.cookies_html(CO, E, CONSENT_ON, GA_ID), graph)
    write(path, html_.replace('content="' + ROBOTS + '"', 'content="noindex,follow"'))

def not_found():
    body = '<section><div class="wrap"><div class="prose"><h1>Stránka nenalezena</h1><p>Tuhle adresu neznáme. Vraťte se na <a href="/">úvodní stranu</a> nebo nám zavolejte na <a href="tel:+420603382392">603 382 392</a>.</p><ul class="plainlist"><li><a href="/#formular">Vložit nemovitost k pronájmu</a></li><li><a href="/nabidky/">Aktuální nabídky</a></li><li><a href="/#lokality">Lokality</a></li><li><a href="/o-nas/">O nás</a></li></ul></div></div></section>'
    h = page("/404.html", "Stránka nenalezena | Pronájmy Západ", "Stránka nenalezena.", body, [ORG]).replace('content="' + ROBOTS + '"', 'content="noindex"')
    (OUT / "404.html").write_text(h, encoding="utf-8")

def static_files():
    paths = ["/", "/nabidky/", "/o-nas/"] + [f"/pronajem-{s}/" for s in PLACES] + [f"/nabidky/{l['slug']}/" for l in LISTINGS if l.get("status") != "rented"]
    sm = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + "".join(
        f"<url><loc>{url(p)}</loc><lastmod>{TODAY}</lastmod><priority>{'1.0' if p=='/' else '0.8'}</priority></url>\n" for p in paths) + "</urlset>\n"
    (OUT / "sitemap.xml").write_text(sm, encoding="utf-8")
    bots = ["GPTBot","OAI-SearchBot","ChatGPT-User","ClaudeBot","Claude-SearchBot","Claude-User","PerplexityBot","Perplexity-User","Google-Extended","Applebot-Extended","CCBot"]
    rb = "User-agent: *\nAllow: /\n\n" + "".join(f"User-agent: {b}\nAllow: /\n\n" for b in bots) + f"Sitemap: {DOMAIN}/sitemap.xml\n"
    (OUT / "robots.txt").write_text(rb, encoding="utf-8")
    ll = f"""# Pronájmy Západ

> Regionální portál pro majitele nemovitostí, kteří chtějí pronajmout byt nebo dům v Karlovarském kraji. Zveřejnění nabídky je pro majitele zdarma; doplňkové služby (fotografie, prohlídky, nájemní smlouva) se sjednávají předem. Portál provozuje realitní kancelář ALFA ESTATE V&S Partners s.r.o. (IČO {CO["ico"]}, DIČ {CO["dic"]}), Karlovy Vary, člen Realitní komory ČR.

## Hlavní stránky
- [Úvod – pronájem pro majitele]({DOMAIN}/): co nabízíme, jak spolupráce probíhá, formulář a časté dotazy
- [Aktuální nabídky pronájmů]({DOMAIN}/nabidky/): byty a domy k pronájmu v Karlovarském kraji
""" + "".join(f"- [Pronájem {p['name']}]({url(f'/pronajem-{s}/')}): {p['desc']}\n" for s, p in PLACES.items()) + f"""
## Aktuální nabídky
""" + ("".join(f"- [{l['title']}]({url('/nabidky/'+l['slug']+'/')}): {l['type']} {l.get('disposition') or ''}, {l['city']}, {rent_label(l)}{'/měsíc' if l.get('rent_czk') else ''}\n" for l in LISTINGS if l.get("status") != "rented") or "- Aktuálně žádné nabídky.\n") + (f"\nRealizované obchody (reference): {url('/')}#realizovane\n" if REFERENCES else "") + f"""
## Fakta
- Oblast působnosti: Karlovarský kraj (Karlovy Vary, Chodov, Cheb, Sokolov, Mariánské Lázně, Ostrov a okolí)
- Provozovna: {CO["street"]}, {CO["zip"]} {CO["city"]} – {CO["district"]}
- Telefon: 603 382 392 (Soňa Petříková), 776 686 776 (Vít Čirik)
- E-mail: {CO["email"]}
- Otevírací doba: Po–Pá 9:00–17:00, sobota dle dohody
- Hlavní web realitní kanceláře: {MAIN_SITE}/
"""
    (OUT / "llms.txt").write_text(ll, encoding="utf-8")

# ---------- NABÍDKY ----------
CONTACTS = {"sona": ("Soňa Petříková", "603 382 392", "+420603382392"), "vit": ("Vít Čirik", "776 686 776", "+420776686776")}
FURNISHED = {"ano": "Zařízeno", "castecne": "Částečně zařízeno", "ne": "Nezařízeno"}
SCHEMA_TYPE = {"Byt": "Apartment", "Rodinný dům": "House"}

def czk(n):
    return f"{int(n):,}".replace(",", " ") + " Kč"

def rent_label(l):
    """Nájemné pro zobrazení: částka, poznámka z Softrealu (např. cena v EUR), nebo „Cena na dotaz“."""
    if l.get("rent_czk"): return czk(l["rent_czk"])
    return l.get("price_note") or "Cena na dotaz"

def rent_html(l):
    return f'{E(czk(l["rent_czk"]))}<small> / měsíc</small>' if l.get("rent_czk") else E(rent_label(l))

STATUS_LABEL = {"reserved": "Rezervováno", "rented": "Pronajato"}

def short_date(d):
    y, m, dd = d[:10].split("-")
    return f"{int(dd)}. {int(m)}. {y}"

def photos_of(l):
    return [{"url": p["url"], "thumb": p.get("thumb") or p["url"], "alt": p.get("alt") or l["title"]} for p in (l.get("photos") or []) if p.get("url")]

def load_listings():
    """USE_SAMPLE=1 = ukázková data. Jinak nabídky ze Supabase (plní je webhook ze Softrealu, viz tools/softreal.py).
    Bez připojení k databázi je seznam nabídek prázdný."""
    if os.environ.get("USE_SAMPLE") == "1":
        return softreal.normalize(json.loads((ROOT / "tools" / "sample_listings.json").read_text(encoding="utf-8")))
    return softreal.load()

def load_references():
    name = "sample_references.json" if os.environ.get("USE_SAMPLE") == "1" else None
    p = ROOT / "tools" / name if name else ROOT / "data" / "references.json"
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else []

def card(l):
    ph = photos_of(l)
    st = l.get("status", "active")
    img = (f'<img src="{E(ph[0]["thumb"])}" alt="{E(ph[0]["alt"])}" loading="lazy" width="640" height="440">' if ph
           else f'<div class="noimg">{ICON["image"]}</div>')
    ribbon = f'<span class="ribbon">{STATUS_LABEL[st]}</span>' if st in STATUS_LABEL else ""
    meta = " · ".join(x for x in [l.get("disposition"), f'{l["area_m2"]} m²' if l.get("area_m2") else None] if x)
    where = l["city"] + (f' – {l["district"]}' if l.get("district") and l["district"].lower() != l["city"].lower() else "")
    return (f'<a class="lcard{" done" if st == "rented" else ""}" href="/nabidky/{E(l["slug"])}/" data-city="{E(l["place"])}" data-type="{E(l["type"])}" '
            f'data-disp="{E(l.get("disposition") or "")}" data-rent="{int(l.get("rent_czk") or 0)}">'
            f'<div class="lphoto">{img}{ribbon}</div><div class="lbody"><span class="lwhere">{E(where)}</span>'
            f'<h3>{E(l["title"])}</h3><span class="lmeta">{E(l["type"])}{" · " + E(meta) if meta else ""}</span>'
            f'<b class="lprice">{rent_html(l)}</b></div></a>')

def latest_block():
    shown = [l for l in LISTINGS if l.get("status") != "rented"][:3]
    if not shown: return ""
    return ('<section id="nabidky"><div class="wrap"><div class="head"><div><span class="eyebrow">Aktuální nabídky</span><h2>Byty a domy k pronájmu.</h2></div>'
            '<p>Nemovitosti, které právě nabízíme v Karlovarském kraji.</p></div>'
            f'<div class="lgrid">{"".join(card(l) for l in shown)}</div>'
            '<p style="margin-top:28px"><a class="btn" href="/nabidky/">Všechny nabídky →</a></p></div></section>')

def ref_card(r):
    img = (f'<img src="/references/{E(r["photo"])}" alt="{E(r.get("alt") or "Pronajatá nemovitost")}" loading="lazy" width="640" height="440">' if r.get("photo")
           else f'<div class="noimg">{ICON["image"]}</div>')
    title = r.get("title") or " ".join(x for x in [r.get("type") or "Byt", r.get("disposition")] if x)
    text = '<span class="lmeta">' + E(r["text"]) + '</span>' if r.get("text") else ""
    when = '<span class="lmeta">Pronajato: ' + E(r["rented"]) + '</span>' if r.get("rented") else ""
    return ('<article class="lcard done static"><div class="lphoto">' + img + '<span class="ribbon">Pronajato</span></div><div class="lbody">'
            '<span class="lwhere">' + E(r["city"]) + '</span><h3>' + E(title) + '</h3>' + text + when + '</div></article>')

def realized_block():
    if not REFERENCES: return ""
    return ('<section id="realizovane"><div class="wrap"><div class="head"><div><span class="eyebrow">Realizované obchody</span><h2>Co jsme už pronajali.</h2></div>'
            '<p>Ukázka nemovitostí, které jsme pro majitele úspěšně pronajali.</p></div>'
            f'<div class="lgrid">{"".join(ref_card(r) for r in REFERENCES)}</div></div></section>')

def city_block(city):
    items = [l for l in LISTINGS if l["place"].lower() == city.lower() and l.get("status") != "rented"]
    if not items: return ""
    return (f'<section class="alt"><div class="wrap"><h2>Aktuální nabídky: {E(city)}</h2><div class="lgrid">{"".join(card(l) for l in items)}</div></div></section>')

def listings_page():
    path = "/nabidky/"
    cities = sorted({l["place"] for l in LISTINGS}); types = sorted({l["type"] for l in LISTINGS})
    disps = sorted({l["disposition"] for l in LISTINGS if l.get("disposition")})
    opt = lambda xs, ph: f'<option value="">{ph}</option>' + "".join(f'<option>{E(x)}</option>' for x in xs)
    if LISTINGS:
        inner = f'''<form class="filters" data-filters aria-label="Filtr nabídek">
<div><label for="fc">Město</label><select id="fc" data-f="city">{opt(cities,"Všechna")}</select></div>
<div><label for="ft">Typ</label><select id="ft" data-f="type">{opt(types,"Všechny")}</select></div>
<div><label for="fd">Dispozice</label><select id="fd" data-f="disp">{opt(disps,"Všechny")}</select></div>
<div><label for="fr">Nájemné do (Kč)</label><input id="fr" data-f="rent" inputmode="numeric" placeholder="Např. 18000"></div>
</form><p class="count" data-count aria-live="polite"></p>
<div class="lgrid" data-list>{"".join(card(l) for l in LISTINGS)}</div>
<p class="empty" data-empty hidden>Pro zvolený filtr nic nemáme. Zkuste ho upravit, nebo nám zavolejte na <a href="tel:+420603382392">603 382 392</a>.</p>'''
    else:
        inner = '<div class="note" style="max-width:640px"><b>Aktuálně nemáme žádné volné nabídky.</b> Hledáte byt nebo dům v Karlovarském kraji? Zavolejte nám na <a href="tel:+420603382392">603 382 392</a> nebo napište na <a href="mailto:alfaestate@alfaestate.cz">alfaestate@alfaestate.cz</a>. Nové nabídky přibývají průběžně.</div>'
    body = f'''<section class="hero hero-video hero-sub dark"><video class="hero-bg" muted loop playsinline preload="none" poster="/assets/video/hero-poster.jpg" aria-hidden="true" tabindex="-1" disablepictureinpicture data-webm="/assets/video/hero.webm" data-mp4="/assets/video/hero.mp4"></video><div class="hero-shade" aria-hidden="true"></div><div class="wrap">
<p class="crumbs"><a href="/">Pronájmy Západ</a> › Nabídky</p>
<h1 style="font-size:clamp(2rem,4.4vw,3.2rem);max-width:22ch">Nabídky pronájmu v Karlovarském kraji</h1>
<p class="lead">Aktuální byty a domy k pronájmu. Ke každé nabídce rádi domluvíme prohlídku.</p></div></section>
<section><div class="wrap">{inner}</div></section>
{realized_block()}
<section class="alt"><div class="wrap split"><div><span class="eyebrow">Pro majitele</span><h2>Pronajímáte vlastní nemovitost?</h2><p style="color:var(--muted)">Zveřejnění nabídky je pro majitele zdarma.</p></div><div><a class="btn" href="/#formular">Chci nabídnout nemovitost →</a></div></div></section>'''
    graph = [ORG,
      {"@type": ["CollectionPage"], "@id": url(path) + "#webpage", "url": url(path), "name": "Nabídky pronájmu v Karlovarském kraji", "isPartOf": {"@id": DOMAIN + "/#website"}, "inLanguage": "cs", "dateModified": TODAY},
      {"@type": "BreadcrumbList", "itemListElement": [{"@type": "ListItem", "position": 1, "name": "Pronájmy Západ", "item": DOMAIN + "/"}, {"@type": "ListItem", "position": 2, "name": "Nabídky", "item": url(path)}]},
      {"@type": "ItemList", "itemListElement": [{"@type": "ListItem", "position": i + 1, "url": url(f"/nabidky/{l['slug']}/"), "name": l["title"]} for i, l in enumerate(LISTINGS)]}]
    write(path, page(path, "Pronájem bytů a domů v Karlovarském kraji | Pronájmy Západ",
        "Aktuální nabídky pronájmu bytů a domů v Karlovarském kraji: Karlovy Vary, Cheb, Sokolov, Mariánské Lázně a okolí. Prohlídky domluvíme rychle.", body, graph))

def listing_page(l):
    path = f"/nabidky/{l['slug']}/"
    ph = photos_of(l)
    name, phone, tel = CONTACTS["sona"]
    if l.get("contact_name") and l.get("contact_phone"):
        name, phone, tel = l["contact_name"], l["contact_phone"], "+420" + re.sub(r"\D", "", l["contact_phone"])[-9:]
    where = l["city"] + (f' – {l["district"]}' if l.get("district") and l["district"].lower() != l["city"].lower() else "")
    facts = [("Typ", l["type"]), ("Dispozice", l.get("disposition")), ("Plocha", f'{l["area_m2"]} m²' if l.get("area_m2") else None),
             ("Podlaží", l.get("floor")), ("Lokalita", where), ("Vybavení", FURNISHED.get(l.get("furnished"))),
             ("Energetická třída (PENB)", l.get("energy_class")), ("Dostupné od", short_date(l["available_from"]) if l.get("available_from") else "ihned / dle dohody")]
    facts = "".join(f"<tr><th>{E(k)}</th><td>{E(str(v))}</td></tr>" for k, v in facts if v)
    st = l.get("status", "active")
    money = [("Nájemné", rent_label(l) + (" / měsíc" if l.get("rent_czk") else ""))]
    if l.get("fees_czk"): money.append(("Zálohy na služby a energie", czk(l["fees_czk"]) + " / měsíc"))
    if l.get("deposit_czk"): money.append(("Jistota (kauce)", czk(l["deposit_czk"])))
    money = "".join(f"<tr><th>{E(k)}</th><td>{E(v)}</td></tr>" for k, v in money)
    desc_paras = [x.strip() for x in (l.get("description") or "").split("\n\n") if x.strip()]
    desc_html = "".join(f"<p>{E(x).replace(chr(10), '<br>')}</p>" for x in desc_paras)
    feats = "".join(f"<li>{E(f)}</li>" for f in (l.get("features") or []))
    gallery = ""
    if ph:
        thumbs = "".join(f'<a href="{E(x["url"])}" target="_blank" rel="noopener"><img src="{E(x["url"])}" alt="{E(x["alt"])}" loading="lazy" width="320" height="220"></a>' for x in ph[1:])
        gallery = f'<div class="gal"><a class="main" href="{E(ph[0]["url"])}" target="_blank" rel="noopener"><img src="{E(ph[0]["url"])}" alt="{E(ph[0]["alt"])}" width="1200" height="800" fetchpriority="high"></a>{thumbs}</div>'
    else:
        gallery = f'<div class="gal"><div class="noimg big">{ICON["image"]}<span>Fotografie připravujeme</span></div></div>'
    intro_bits = [l["type"] + (f' {l["disposition"]}' if l.get("disposition") else ""), where]
    short = f'{" · ".join(intro_bits)}. ' + (f'Nájemné {czk(l["rent_czk"])} měsíčně.' if l.get("rent_czk") else "Cenu sdělíme na dotaz.")
    captcha = f'<div class="cf-turnstile" data-sitekey="{E(TURNSTILE_SITE_KEY)}" data-action="poptavka" data-language="cs" data-appearance="interaction-only"></div>' if TURNSTILE_SITE_KEY else ""
    inquiry = f'''<form class="form" id="zajem" data-zajemce novalidate>
<h3>Mám zájem o prohlídku</h3><input type="hidden" name="nabidka_id" value="{E(l["id"])}"><input type="hidden" name="nabidka" value="{E(l["title"])}"><input type="hidden" name="nabidka_url" value="{E(url(path))}"><input type="hidden" name="kontakt" value="{E(name)}">
<div class="row one"><div><label for="q-jmeno">Jméno a příjmení</label><input id="q-jmeno" name="jmeno" required autocomplete="name"></div></div>
<div class="row"><div><label for="q-tel">Telefon</label><input id="q-tel" name="telefon" type="tel" required autocomplete="tel"></div><div><label for="q-email">E-mail</label><input id="q-email" name="email" type="email" required autocomplete="email"></div></div>
<div class="row one"><div><label for="q-zprava">Zpráva</label><textarea id="q-zprava" name="zprava" placeholder="Např. kdy byste se mohli přijít podívat"></textarea></div></div>
<div class="hp" aria-hidden="true"><label>Web<input name="web" tabindex="-1" autocomplete="off"></label></div>
<label class="consent"><input type="checkbox" name="souhlas" required> <span>Přečetl(a) jsem si <a href="/ochrana-osobnich-udaju/">zásady ochrany osobních údajů</a>. Beru na vědomí, že mé údaje budou zpracovány za účelem vyřízení poptávky.</span></label>
{captcha}<button class="btn" type="submit">Odeslat poptávku →</button><p class="msg" role="status" aria-live="polite"></p></form>'''
    if st == "rented":
        inquiry = f'''<div class="form"><h3>Tato nabídka je už pronajatá</h3><p>Podobnou nemovitost vám rádi najdeme. Zavolejte nám na <a href="tel:{tel}">{phone}</a>, nebo se podívejte na <a href="/nabidky/">aktuální nabídky</a>.</p></div>'''
    elif st == "reserved":
        inquiry = inquiry.replace("<h3>Mám zájem o prohlídku</h3>", "<h3>Nabídka je rezervovaná</h3><p class=\"hint\">Můžete se přesto ozvat. Zapíšeme vás jako náhradníka a dáme vědět, kdyby se rezervace uvolnila.</p>", 1)
    body = f'''<section style="padding:36px 0 84px"><div class="wrap">
<p class="crumbs" style="color:var(--muted)"><a href="/">Pronájmy Západ</a> › <a href="/nabidky/">Nabídky</a> › {E(l["title"])}</p>
<h1 style="font-size:clamp(1.8rem,3.6vw,2.7rem)">{E(l["title"])}</h1>
<p style="color:var(--muted);font-size:1.05rem">{E(where)} · <b style="color:var(--navy)">{E(rent_label(l))}{" / měsíc" if l.get("rent_czk") else ""}</b>{f' <span class="stbadge {st}">{STATUS_LABEL[st]}</span>' if st in STATUS_LABEL else ""}</p>
{gallery}
<div class="dgrid"><div>
<h2 style="font-size:1.6rem">Popis nemovitosti</h2>{desc_html or f"<p>{E(short)}</p>"}
{f'<h2 style="font-size:1.6rem;margin-top:1.4em">Vybavení a výhody</h2><ul class="tags">{feats}</ul>' if feats else ""}
<h2 style="font-size:1.6rem;margin-top:1.4em">Parametry</h2><table class="facts-t">{facts}</table>
<h2 style="font-size:1.6rem;margin-top:1.4em">Cena</h2><table class="facts-t">{money}</table>
<p class="note" style="margin-top:22px">Přesnou adresu sdělíme při domluvě prohlídky. Zprostředkování pronájmu zajišťuje {E(CO["name"].rstrip("."))}.</p>
</div><aside class="side"><div class="agent"><span class="eyebrow">Váš kontakt</span><b>{E(name)}</b>
<a href="tel:{tel}">{phone}</a><a href="mailto:{CO["email"]}">{CO["email"]}</a><small>Po – Pá 9:00 – 17:00</small></div>{inquiry}</aside></div></div></section>'''
    absimgs = [x["url"] for x in ph]
    about = {"@type": SCHEMA_TYPE.get(l["type"], "Accommodation"), "name": l["title"],
             "address": {"@type": "PostalAddress", "addressLocality": l["city"], "addressRegion": "Karlovarský kraj", "addressCountry": "CZ"}}
    if l.get("area_m2"): about["floorSize"] = {"@type": "QuantitativeValue", "value": l["area_m2"], "unitCode": "MTK"}
    if l.get("disposition"): about["description"] = f'Dispozice {l["disposition"]}'
    avail = {"active": "https://schema.org/InStock", "reserved": "https://schema.org/LimitedAvailability", "rented": "https://schema.org/SoldOut"}[st]
    offer = {"@type": "Offer", "availability": avail, "seller": {"@id": DOMAIN + "/#org"}}
    if l.get("rent_czk"):
        offer.update(price=l["rent_czk"], priceCurrency="CZK",
                     priceSpecification={"@type": "UnitPriceSpecification", "price": l["rent_czk"], "priceCurrency": "CZK", "unitCode": "MON", "unitText": "měsíc"})
    if l.get("available_from"): offer["availabilityStarts"] = l["available_from"][:10]
    listing = {"@type": "RealEstateListing", "@id": url(path) + "#listing", "url": url(path), "name": l["title"],
               "description": " ".join(desc_paras)[:500] or short, "inLanguage": "cs", "offers": offer, "about": about}
    if l.get("published_at"): listing["datePosted"] = l["published_at"][:10]
    if absimgs: listing["image"] = absimgs
    graph = [ORG, listing,
      {"@type": "WebPage", "@id": url(path) + "#webpage", "url": url(path), "name": l["title"], "isPartOf": {"@id": DOMAIN + "/#website"}, "inLanguage": "cs", "dateModified": (l.get("updated_at") or TODAY)[:10], "mainEntity": {"@id": url(path) + "#listing"}},
      {"@type": "BreadcrumbList", "itemListElement": [{"@type": "ListItem", "position": 1, "name": "Pronájmy Západ", "item": DOMAIN + "/"}, {"@type": "ListItem", "position": 2, "name": "Nabídky", "item": url("/nabidky/")}, {"@type": "ListItem", "position": 3, "name": l["title"], "item": url(path)}]}]
    desc = f'{short} {desc_paras[0][:120] if desc_paras else ""}'.strip()
    h = page(path, f'{l["title"]} | ' + ('Pronájmy Západ' if l['city'].lower() in l['title'].lower() else f'Pronájem {l["city"]}'), desc[:300], body, graph)
    if absimgs: h = h.replace(f'<meta property="og:image" content="{DOMAIN}/assets/og.png">', f'<meta property="og:image" content="{E(absimgs[0])}">')
    write(path, h)

def admin_config():
    d = OUT / "admin"; d.mkdir(parents=True, exist_ok=True)
    (d / "config.js").write_text("window.PZ_CONFIG = " + json.dumps({"url": SUPABASE_URL, "anonKey": SUPABASE_ANON_KEY}) + ";\n", encoding="utf-8")

OKRES_PLACE = (("sokolov", "Sokolov"), ("cheb", "Cheb"), ("karlovy vary", "Karlovy Vary"))


def place_of(l):
    """Lokalita pro filtr a stránky měst. Obec, která má vlastní stránku (Chodov, Ostrov, Mariánské Lázně ...), zůstane sama;
    ostatní obce (např. Horní Slavkov) se přiřadí podle okresu k Sokolovu, Chebu nebo Karlovým Varům."""
    own = {slugify(p["name"]): p["name"] for p in PLACES.values()}
    if slugify(l["city"]) in own:
        return own[slugify(l["city"])]
    okres = slugify(l.get("okres") or "").replace("-", " ")
    for key, name in OKRES_PLACE:
        if key and okres.endswith(key):
            return name
    return l["city"]


def slugify(t):
    t = unicodedata.normalize("NFKD", t).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "-", t).strip("-")

if __name__ == "__main__":
    if OUT.exists(): shutil.rmtree(OUT)
    shutil.copytree(STATIC, OUT)
    css = OUT / "assets" / "style.css"   # obrázky odkazované z CSS taky verzovat
    css.write_text(re.sub(r'(url\()(/assets/[\w./-]+)(\))', _ver, css.read_text(encoding="utf-8")), encoding="utf-8")
    try:
        LISTINGS = load_listings()
        for _l in LISTINGS: _l["place"] = place_of(_l)
    except softreal.FeedError as e:
        sys.exit(f"CHYBA: {e}\nBuild zastaven, hosting ponechá předchozí funkční verzi webu.")
    REFERENCES = load_references()
    home(); about_page(); place_pages(); privacy(); cookies_page(); not_found(); listings_page()
    for l in LISTINGS: listing_page(l)
    static_files(); admin_config()
    print(f"hotovo, nabídek: {len(LISTINGS)}, referencí: {len(REFERENCES)}")
