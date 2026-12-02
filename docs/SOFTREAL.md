# Napojení na Softreal (webhook „Softreal WP plugin“)

**Stav (2. 12. 2026): příjem nabídek je naprogramovaný a otestovaný na napodobenině Softrealu. Čeká na živé připojení**
(`SOFTREAL_URL`, `SOFTREAL_CHANNEL_ID`, `SOFTREAL_SECRET`, `DEPLOY_HOOK_URL`) a na ověření podle skutečného vzorku XML.
Návod dodavatele je v `docs/softreal-navod-od-dodavatele.md`.

## Jak to funguje
1. Makléřka v Softrealu označí nabídku pro tento web (kanál) nebo ji změní.
2. Softreal zavolá `GET https://pronajmyzapad.cz/api/softreal?channel_id=…&secret=…&softrealAction=add|delete|list&id=…`. Webhook nenese data nabídky.
3. `lib/softreal.js` si stáhne detail a makléře ze Softrealu (XML), uloží nabídku do Supabase (`listings` veřejně čitelné, `listing_raw` neveřejné),
   zařadí fotky do fronty (`listing_photos`) a odpoví JSONem. Fotky se stáhnou, ověří (md5 z hlavičky `Softreal-File-Checksum`), zmenší
   (velká 1600 px, miniatura 640 px, JPEG přes `sharp`) a uloží do veřejného bucketu `listing-photos`. V requestu se na to věnuje až 20 s, zbytek dodělá cron.
4. Změna se označí v `sync_state` (dirty). Když nic nečeká, uplyne prodleva 60 s od poslední změny a od posledního sestavení aspoň 60 s,
   zavolá se **Vercel Deploy Hook** a statický web se sestaví znovu (`tools/build.py` čte nabídky ze Supabase pod anonymním klíčem).
   Více změn za sebou se tak sloučí do jednoho sestavení.

```
Softreal ─GET─► /api/softreal ─► Supabase (listings, listing_raw, listing_photos, bucket listing-photos)
                                        ▲                                   │
              cron /api/softreal-sync ──┘ (dokončí fotky, spustí sestavení)   └─► Deploy Hook ─► build.py ─► web
```

## Pravidla zobrazení
| Co | Jak se zachází |
|---|---|
| Druh a typ | Jen pronájem (`bus_type_id` 2) a druhy z `SOFTREAL_CATEGORIES` (výchozí `4,6,10` = byt, dům, chata). Jinak Softreal dostane `silent: true` a případná stará nabídka se skryje. |
| Stav `sr_status` | 0 aktivní, 1 rezervace (štítek Rezervováno), 3 pronajato (štítek Pronajato, 30 dní, pak zmizí; `RENTED_VISIBLE_DAYS`), 2 archiv a 4 příprava (skryto). Bez `sr_status` se bere `sr_extra_info`. |
| Cena | Měsíční nájemné; za m² / měsíc se násobí plochou, za rok se dělí 12. Bez ceny nebo v EUR se zobrazí „Cena na dotaz“ (nebo poznámka z Softrealu). |
| Adresa | Zobrazuje se jen město a část města, ulice se do veřejných dat vůbec neukládá. |
| Adresa stránky | Vzniká jednou z názvu a ID, pak se nemění, ani když makléřka nabídku přejmenuje. |
| Makléř | Jméno a telefon z `users_detail` (vyžaduje zapnuté zobrazení makléře na webu v Softrealu); jinak výchozí kontakt. |
| Smazání (`delete`, archiv) | Nabídka se skryje, fotky i syrová data se smažou. `delete` vždy vrací OK, i když nabídku neznáme. |

## Mapování polí podle tagů v `xitems`
Tagy parametrů (plocha, dispozice, patro, kauce, PENB, volné od…) jsou **zatím odhady** v `FIELD_TAGS` v `lib/softreal.js`. Dispozice a plocha mají záložní
dohledání z názvu nabídky („2+kk“, „54 m²“). **Po obdržení stránky `…/softreal/publicExportNemovitosti/doc` a vzorku XML se tagy ověří a opraví**
(nebo přepíšou proměnnou `SOFTREAL_FIELD_TAGS`, JSON, bez změny kódu). Syrová data jsou uložená v `listing_raw`, takže jde mapování později znovu ověřit
na skutečných nabídkách.

## Nastavení (proměnné ve Vercelu, Production)
| Proměnná | Význam |
|---|---|
| `SOFTREAL_URL` | adresa instance Softrealu (`https://sN.system.softreal.cz/…`), jen https a doména softreal.cz |
| `SOFTREAL_CHANNEL_ID` | číslo kanálu tohoto webu (1000 + N) |
| `SOFTREAL_SECRET` | exportní heslo (jen písmena a číslice, 32+ znaků), označit jako Sensitive |
| `DEPLOY_HOOK_URL` | adresa Deploy Hooku z Vercelu (Settings, Git, Deploy Hooks), adresa musí být na api.vercel.com, Sensitive |
| `CRON_SECRET`, `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `SUPABASE_ANON_KEY`, `PUBLIC_URL` | už nastavené |
| volitelně `SOFTREAL_CATEGORIES`, `RENTED_VISIBLE_DAYS`, `SOFTREAL_DEPLOY_DELAY_MS`, `SOFTREAL_FIELD_TAGS` | ladění |

## Cron
Denní cron `/api/cleanup` zároveň volá dokončení fotek a sestavení (`runSync`). **Na Vercel Pro doporučuji přidat v `vercel.json` cron `/api/softreal-sync` každých 5 minut (`*/5 * * * *`)**, aby se dokončené fotky a sestavení
zpracovaly do několika minut. Bez častého cronu platí: webhook zpracuje fotky do 20 s sám a sestavení spustí další změna nebo denní cron.

## Bezpečnost
- Secret se porovnává v konstantním čase; špatný secret nebo kanál = HTTP 403 a nic se nezapíše.
- Parametr `system` se ignoruje (nebezpečí podvrženého Softrealu); stahuje se jen z `SOFTREAL_URL`.
- Celá adresa požadavku se neloguje (je v ní secret). Vercel ale adresy požadavků do svých logů zapisuje, proto secret občas vyměnit (v Softrealu i ve Vercelu zároveň).
- Anonymní klíč smí číst jen zobrazitelné nabídky (RLS), syrová data, fronta fotek a stav synchronizace jsou jen pro server (ověřeno testem v databázi).
- Chyba zpracování jedné nabídky nesmí shodit ostatní; Softreal dostane srozumitelnou hlášku (`message`), ne HTTP 500.

## Testy
`npm test` spustí `tests/softreal.test.js` (napodobenina Softrealu, Supabase a Deploy Hooku, 20 testů včetně skutečného zmenšení fotek) a `tests/softreal_build.test.py`.

## První spuštění
Viz kroky v Notionu (úkol 11): secret, Deploy Hook, proměnné, zpráva jednateli, zkušební export 1–2 nabídek, kontrola v Supabase (`listings`, `listing_photos`),
Deployments ve Vercelu a stránky `/nabidky/`. Při problémech: logy funkce `/api/softreal` ve Vercelu a přehled exportů v Softrealu.

## Záložní plán
Ruční administrace nabídek (Supabase) je v historii gitu v commitu `b5e023d`.
