# Napojení na Softreal (webhook „Softreal WP plugin“)

**Stav (3. 12. 2026): příjem nabídek je naprogramovaný podle návodu `softreal-navod-web-exporter.md` a otestovaný na napodobenině Softrealu. Softreal má nastavenou adresu
webhooku i heslo. Čeká na ve Vercelu nastavená `SOFTREAL_SECRET` a `DEPLOY_HOOK_URL` a na ověření se skutečnou nabídkou.**
Návod dodavatele je v `docs/softreal-navod-od-dodavatele.md`.

## Jak to funguje
Podle novějšího návodu `docs/softreal-navod-web-exporter.md` (z `https://s2.system.softreal.cz/alfa/softreal/publicExportNemovitosti/guide`):
1. Makléřka v Softrealu vystaví nabídku na web (nebo ji změní).
2. Softreal zavolá `GET https://pronajmyzapad.cz/api/softreal?system=…&channel_id=…&secret=…&softrealAction=add|delete|list&id=…`. Adresu stačí zadat s lomítkem i bez: Softreal koncové lomítko odřízne a sleduje přesměrování (Vercel `/api/softreal` přesměruje na `/api/softreal/`).
   **Adresu instance (`system`, base64) i číslo webu (`channel_id`) posílá v každém volání**, na webu se nastavuje jen heslo.
3. `lib/softreal.js` ověří heslo (jako první), zamkne nabídku, **nejdřív stáhne všechno** (detail, makléře, nové fotky) a teprve potom přepíše uloženou
   nabídku v Supabase, takže při chybě zůstane stará verze. Fotky se stahují po čtyřech najednou, zmenší se (velká 1600 px, miniatura 640 px, přes `sharp`) a uloží do
   veřejného bucketu `listing-photos`. Stejné `export_id` se nestahuje znovu, fotky, které v XML už nejsou, se smažou až po uložení.
4. Odpoví `{"ok":true,"url":"…"}` (HTTP 200). Chyba je HTTP 4xx/5xx a `{"error":"česky co opravit"}`, nikdy s `ok`.
5. Když se nabídka změnila, zavolá se **Vercel Deploy Hook** a statický web se sestaví znovu (`tools/build.py` čte nabídky ze Supabase pod anonymním klíčem).

```
Softreal ─GET─► /api/softreal ─► Supabase (listings, listing_raw, listing_photos, listing_locks, bucket listing-photos)
                                          │
                                          └─► (změna) Deploy Hook ─► build.py ─► web
```

| Akce | Odpověď |
|---|---|
| `add` | `{"ok":true,"url":"https://pronajmyzapad.cz/nabidky/<slug>/"}`; nabídka na web nepatří (prodej, projekt, budova, zahraničí, jiný druh): `{"ok":true,"silent":true}` a případná stará nabídka se skryje |
| `delete` | `{"ok":true}`, i když nabídku neznáme; nabídka se skryje, fotky a syrová data se smažou |
| `list` | `{"ok":true,"message":"OK","list":[{"softreal_id":1234},{"softreal_id":1235}]}`, jen nabídky ze Softrealu; při chybě HTTP 500, nikdy neúplný seznam |
| chyba | 403 špatné heslo (kontroluje se jako první, i když není nastavené), 400 chybný požadavek nebo adresa mimo softreal.cz, 422 chyba v nabídce, 502 Softreal nejde stahovat nebo zpracování trvá příliš dlouho, 503 nabídku právě zpracováváme, 500 chyba webu |

Softreal volá webhook synchronně po balíčcích (zhruba 4 nabídky každé 2 minuty, při prázdné frontě do 2 minut). Při chybě export sám znovu nespustí, makléřka musí nabídku vystavit znovu.
Archivace nebo změna stavu: nejdřív přijde `delete`, a pokud makléřka exportuje pronajatou, rezervovanou nebo prodanou nabídku, přijde `add` se stavem.

## Pravidla zobrazení
| Co | Jak se zachází |
|---|---|
| Druh a typ | Jen pronájem (`bus_type_id` 2), prefix `N` (ne projekt `D`, budova `C`, zahraničí `F`) a druhy z `SOFTREAL_CATEGORIES` (výchozí `4,6,10` = byt, dům, chata). |
| Stav `sr_status` | 0, 5, 6 zobrazit, 1 rezervace (štítek Rezervováno), 3 pronajato (štítek Pronajato, 30 dní, pak zmizí; `RENTED_VISIBLE_DAYS`), 2 archiv a 4 příprava skrýt. `sr_extra_info` se nepoužívá. |
| Cena | Měsíční nájemné; za m² / měsíc se násobí plochou, za rok se dělí 12. **Cena 0 (skrytá) a 1 („Info v RK“) není částka**, stejně jako cizí měna: zobrazí se „Cena na dotaz“ (nebo poznámka z Softrealu). |
| Pole | Dispozice `sr_flat_kind_name`, plocha `sr_usable_area`, podlaží `sr_floor_number`/`sr_floors`, vybavení `furnished` (1 ano, 2 ne, 3 částečně), volné od `ready_date`, PENB `energy_efficiency_rating`, balkon, lodžie, terasa, sklep, garáž, parkování, výtah, bazén jen při hodnotě **1** (`-1` je ne). Dispozice a plocha mají záložní dohledání z názvu nabídky. |
| Fotky | Podle `sequence_order`; 404 se vynechá; soubor, který není JPEG, nebo jiná chyba stažení = chyba celého `add`; fotka s `room_type` 27 (nesouvisející) se nezobrazí. Videa se neukládají. |
| Popis | HTML se odstraní, `&amp;` se převede zpátky jednou, na webu se text escapuje. |
| Adresa | Zobrazuje se jen město a část města, ulice se do veřejných dat vůbec neukládá. |
| Adresa stránky | Vzniká jednou z názvu a ID, pak se nemění. |
| Makléř | Jméno (s tituly) a telefon z `users_detail`, jen když je u makléře zapnuté zobrazení na webu a `is_valid` není 0; jinak výchozí kontakt. Chyba stažení makléře (kromě 404) je chyba celého `add`. |
| Kauce, zálohy | Tagy zatím neznáme (odhady v `FIELD_TAGS`), doplní se podle prvního skutečného XML. |

## Souběžná volání
Stejné volání může přijít víckrát a další pokus i když první ještě běží. Pro `add` i `delete` se používá zámek podle čísla nabídky v databázi (`listing_locks`);
druhé volání počká a pak jen potvrdí stejný výsledek (fotky se znovu nestahují).

## Nastavení (proměnné ve Vercelu, Production)
| Proměnná | Význam |
|---|---|
| `SOFTREAL_SECRET` | exportní heslo (vygeneruje a zadá klient v Softrealu, **Nástroje → Exporty**), Sensitive |
| `DEPLOY_HOOK_URL` | adresa Deploy Hooku z Vercelu (Settings, Git, Deploy Hooks), musí být na api.vercel.com, Sensitive |
| `CRON_SECRET`, `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `SUPABASE_ANON_KEY`, `PUBLIC_URL` | už nastavené |
| volitelně `SOFTREAL_CHANNEL_ID`, `SOFTREAL_CATEGORIES`, `RENTED_VISIBLE_DAYS`, `SOFTREAL_FIELD_TAGS` | ladění (`SOFTREAL_URL` už není potřeba, adresa přichází v každém volání) |

## Cron
Změna spouští sestavení webu hned. Denní cron `/api/cleanup` zároveň volá `runSync`: pokud se sestavení po změně nepodařilo spustit (výpadek Deploy Hooku), zopakuje ho.
Funkce `api/softreal.js` má limit 30 s (výchozí v `vercel.json`; delší limit u tohoto tarifu Vercel odmítl a nasazení selhalo), proto import vrací po 25 s chybu a nabídku je nutné vystavit znovu (běžné nabídky s desítkami fotek se stihnou). Jde změnit proměnnou `SOFTREAL_BUDGET_MS`, pokud tarif dovolí delší limit.

## Bezpečnost
- Heslo se porovnává v konstantním čase a kontroluje se jako první; bez nastaveného hesla se odmítnou všechna volání.
- Stahuje se jen z `https://` adres na `softreal.cz` a jeho subdoménách (kontroluje se celá adresa, bez přihlašovacích údajů a portu); přesměrování se nesleduje.
- Celá adresa požadavku se neloguje (je v ní heslo). Vercel ale adresy požadavků zapisuje do svých logů, proto heslo občas vyměnit (v Softrealu stačí vygenerovat nové a zadat ho ve Vercelu).
- Anonymní klíč smí číst jen zobrazitelné nabídky (RLS); syrová data, fronta fotek, zámky a stav synchronizace jsou jen pro server.
- Chyba zpracování jedné nabídky nesmí shodit ostatní.

## Testy
`npm test` spustí `tests/softreal.test.js` (napodobenina Softrealu, Supabase a Deploy Hooku, 24 testů včetně souběžných volání a skutečného zmenšení fotek) a `tests/softreal_build.test.py`.

## První spuštění
Viz kroky v Notionu (úkol 11): secret, Deploy Hook, proměnné, zpráva jednateli, zkušební export 1–2 nabídek, kontrola v Supabase (`listings`, `listing_photos`),
Deployments ve Vercelu a stránky `/nabidky/`. Při problémech: logy funkce `/api/softreal` ve Vercelu a přehled exportů v Softrealu.

## Záložní plán
Ruční administrace nabídek (Supabase) je v historii gitu v commitu `b5e023d`.
