# Pronájmy Západ: podklady pro případovou studii

Detailní záznam toho, co se na projektu udělalo, v jakém pořadí, proč a co z toho plyne. Je psaný jako surovina: z něj si můžeš vytáhnout krátkou verzi na web, delší článek nebo prezentaci. Čísla, která jsem nemohl ověřit, jsou označená jako odhad. Citlivé údaje (klíče, hesla, přístupy, e-maily, telefony) tu nejsou a do studie nepatří.

---

## 1. Shrnutí na jeden odstavec

Pro realitní kancelář ALFA ESTATE V&S Partners (Karlovy Vary) vznikl regionální portál **Pronájmy Západ** (pronajmyzapad.cz). Web zveřejňuje nabídky pronájmů v Karlovarském kraji, **nabídky si sám bere z realitního softwaru Softreal** (makléři nic nepřepisují), a umožňuje majitelům poslat podklady k nemovitosti včetně fotek z telefonu. Každá poptávka a každý podklad spustí automatický tok: e-mail makléři, potvrzení odesílateli, záznam do tabulky a (u majitelů) neveřejná administrace pro makléřku. Celé to běží na statickém webu s malou serverovou částí, bez WordPressu, bez měsíčních poplatků za pluginy a s ohledem na GDPR a bezpečnost. Realizace trvala zhruba od 22. 10. do 4. 12. 2026 (necelých 7 týdnů kalendářně), většinu času zabralo čekání na klientku a na dodavatele Softrealu, ne samotné programování.

---

## 2. Zadání a výchozí situace

**Klient:** realitní kancelář s dlouhou historií v regionu (kancelář uvádí 16+ let na trhu a stovky až tisíce zprostředkovaných obchodů, přesná čísla na webu potvrdila sama).

**Problém:**
- Kancelář má hlavní web a realitní software (Softreal), ale chyběl jí web zaměřený přímo na **majitele, kteří chtějí pronajmout**, a na **nájemce, kteří hledají byt v regionu**.
- Zveřejnění nabídky znamená u většiny systémů ruční práci na dvou místech (software a web).
- Poptávky se zachytávaly ručně, bez jednotného procesu.

**Cíle:**
1. Získat více nabídek od majitelů (formulář s fotkami, jasná nabídka služby, důvěra).
2. Mít nabídky na webu bez ruční práce, ať se změny a stažení nabídek promítnou samy.
3. Zachytit každou poptávku, nic neztratit, odpovědět rychle.
4. Být dohledatelní (Google, Seznam, Bing, AI vyhledávání).
5. Mít vše v souladu s GDPR a snadno předatelné klientce.

**Rozsah a cena:** finální nabídka „Web + Nabídky ze Softrealu + Formulář s fotkami“ za 39 000 Kč, fakturace po polovinách (záloha 50 % při objednávce, zbytek po schválení). Kalendářní odhad v plánu byl 4–6 týdnů, hodinový odhad zbývající práce na začátku fáze napojení zhruba 35–50 hodin (odhad, skutečné hodiny jsme neměřili).

---

## 3. Architektura a volba technologií

| Vrstva | Volba | Proč |
|---|---|---|
| Web | Statický generátor v Pythonu (`tools/build.py`) do složky `dist/` | Rychlost, bezpečnost, žádný CMS k hackování, levný provoz, plná kontrola nad SEO a HTML |
| Hosting | Vercel (zatím tarif Hobby) | Nasazení z gitu, CDN, serverové funkce pro formuláře a webhook, cron |
| Databáze a soubory | Supabase (EU region) | Neveřejná tabulka podkladů, neveřejné úložiště fotek, přihlášení makléřky, pravidla přístupu na úrovni řádků |
| Automatizace | Make (scénáře A a B) | E-maily makléřům, potvrzení odesílateli, řádek do Google tabulky; klient si to může sám upravit bez programátora |
| Antispam | Cloudflare Turnstile + honeypot + časová past + limit 5 odeslání za hodinu z IP | Bez otravných obrázkových hádanek, widget se ukáže jen když je potřeba |
| Zdroj nabídek | Softreal Web Exporter (webhook) | Softreal sám volá náš web, když se nabídka změní |
| Měření | Vercel Web Analytics | Bez cookies, bez souhlasové lišty |
| Verzování a testy | GitHub + CI (sestavení a testy při každém pushi) | Bezpečné změny, dohledatelná historie |

**Klíčové architektonické rozhodnutí:** web se **přegeneruje** při změně nabídky (Softreal volá webhook, ten uloží data do Supabase a zavolá Vercel Deploy Hook, ten spustí nové sestavení). Návštěvník tak dostává hotový statický HTML soubor, ne dotaz do databáze. Výsledek: rychlý web, žádná databáze veřejně vystavená, minimální útočná plocha. Cena za to: nabídka se na webu objeví po minutě, ne po vteřině.

**Proč ne WordPress:** nabídka pluginů pro realitní import je drahá a křehká, formulář s fotkami z telefonu by potřeboval další pluginy a údržbu, bezpečnostní aktualizace by někdo musel hlídat. Zde je jediná „údržba“ Vercel, Supabase a Make.

---

## 4. Časová osa projektu

| Datum | Co se stalo |
|---|---|
| 22. 10. | První verze: úvodní stránka, lokální stránky měst, SEO a příprava pro AI vyhledávání |
| 22.–25. 10. | Nabídky pronájmu a administrace, první verze Make scénáře, stavy Pronajato/Rezervováno, sekce realizovaných obchodů, úprava podle finální nabídky |
| 16. 11. | Přechod na Vercel, nová lokalita Chodov, **formulář majitele s fotkami a administrace podkladů** |
| 19. 11. | Make scénáře A a B hotové a otestované naostro, formulář „Mám zájem“ přes serverovou funkci, GDPR a cookies, zabezpečení administrace, video v hero, mobilní lišta, balíček dokumentů pro klientku, logo, stránka O nás |
| 21. 11. | Plán napojení Softrealu podle návodu dodavatele |
| 30. 11. | **Přestavba webu podle analýzy** (nový hero, řada důkazů, časová osa, lidé, fotodlaždice, dvoukrokový formulář) |
| 1. 12. | Fotky měst, drobné vizuální a čitelnostní úpravy |
| 2. 12. | **Ostrá doména**, webhook /api/softreal s fotkami, mazáním a zámky, kontrola Turnstile na serveru |
| 3. 12. | Zkouška s dodavatelem (první skutečná nabídka prošla), seznamový meta tag, řazení podle okresu, design a video na stránce Nabídky |
| 4. 12. | Doladění podle skutečných dat, dokumentace pro předání, Vercel Analytics, finální drobnosti |

---

## 5. Co přesně se postavilo

### 5.1 Veřejný web

- **Úvodní stránka** se živým video pozadím (stažené jen na desktopu, na mobilu statický obrázek, respektuje preferenci omezeného pohybu), řada důkazů (čísla kanceláře), „Co za vás uděláme“, časová osa spolupráce, lidé, fotodlaždice lokalit, dvoukrokový formulář.
- **6 lokalit**: Karlovy Vary, Chodov, Cheb, Sokolov, Mariánské Lázně, Ostrov, každá s vlastní stránkou, hlavičkou z fotky města a odkazy na ostatní lokality jako fotodlaždice.
- **Stránka Nabídky** s filtrem (město, dispozice) a **detail nabídky** s galerií, štítky Rezervováno / Pronajato, „cena na dotaz“, tlačítkem Zavolat a formulářem „Mám zájem“.
- **Pro majitele**: vysvětlení služby (zveřejnění zdarma, cena se řekne předem) a formulář.
- **O nás**, **Časté dotazy**, **Zásady ochrany osobních údajů**, **Zásady cookies**.
- Horní lišta s odkazem na odhad ceny nemovitosti (cross-sell na další web kanceláře), mobilní lišta Zavolat / Mám zájem.
- Jednotný design: tmavě modrá + zlatá, patkový nadpisový font, jednotné zaoblení 6 px, klikací plochy minimálně 44 px.

### 5.2 Formulář majitele s fotkami

- Dvoukrokový: nejdřív minimum povinných údajů, pak nepovinné (e-mail je záměrně nepovinný, aby formulář nikoho neodradil).
- Nahrávání fotek **přímo z telefonu**, zmenšení v prohlížeči před odesláním, kontrola, že jde o JPEG, limit počtu a velikosti.
- Odeslání přes malou serverovou funkci (ověření Turnstile včetně action a hostname, antispam, limit odeslání).
- Fotky a data jdou do **neveřejného** úložiště a tabulky v Supabase.
- Makléřka dostane e-mail s odkazem do **administrace**: přihlášení, seznam podle stavu (Nová / V řešení / Převzato / Zamítnuto), detail s galerií, poznámka, stažení všech fotek jedním souborem, smazání.
- Automatické mazání po lhůtách (Nová, V řešení a Převzato po 90 dnech, Zamítnuto po 30 dnech, nedokončené po 1 dni), řešené denním cronem, aby web nehromadil osobní údaje.

### 5.3 Formulář „Mám zájem“ u nabídky

- Jde přes naši serverovou funkci, ne přímo do Make, takže **adresa webhooku Make není veřejná** a dá se chránit antispamem.
- Make pošle e-mail makléři, potvrzení odesílateli a zapíše řádek do Google tabulky (záloha a přehled, stav vyřízení se odklikává rozbalovacím seznamem).

### 5.4 Napojení na Softreal (největší technický kus)

Webhook `/api/softreal` podle návodu dodavatele. Softreal volá náš web a posílá akce `add`, `delete`, `list`.

- Ověření **secretu** (špatný secret vrací 403 jako v návodu).
- `add`: stažení detailu nabídky (XML), mapování polí, stažení údajů makléře, fronta fotek (stažení, kontrola **md5 kontrolního součtu**, zmenšení, uložení do Supabase Storage), zámek proti souběžnému zpracování stejné nabídky, nakonec spuštění nového sestavení webu přes Deploy Hook.
- `delete`: nabídka zmizí z webu (odpověď vždy OK, i pro neexistující nabídku).
- `list`: vrací seznam ID nabídek, které web má (Softreal podle toho dopočítá, co chybí).
- **Tiché chyby** pro nabídky, které web nemá zobrazit (např. prodej): odpověď `silent: true`, aby Softreal neukazoval makléřům chybu.
- Limit: import se musí vejít do **25 sekund** (limit funkce na Vercelu), proto se fotky dokončují ve frontě.
- 44 automatických testů a atrapa Softrealu (`tests/mock-softreal.js`) pro lokální zkoušky.

**Mapování podle skutečných dat** (poučení z prvního skutečného XML):
- Plocha se bere z **celkové plochy**, protože ta odpovídá ploše v názvu; „užitná plocha“ se lišila.
- Datum dostupnosti může být v minulosti nebo překlep (např. „0026-12-11“): neplatné a minulé datum se **nezobrazí**.
- Kauce a zálohy se v XML nevyskytují strukturovaně, jen v textu popisu; web je nepředstírá jako samostatná pole.
- Lokalita: pole `region` obsahuje název **okresu**. Obec bez vlastní stránky se tak zařadí pod správný okresní město (Horní Slavkov spadá pod Sokolov).
- Makléř se zobrazí jen, pokud má ve Softrealu zapnuté zobrazení na webu; jinak se ukáže obecný kontakt kanceláře.

### 5.5 SEO a viditelnost

- Kanonické adresy, `www` trvale přesměrované na hlavní doménu, sitemap.xml, robots.txt, `llms.txt` pro AI vyhledávání.
- Strukturovaná data (schema.org): organizace, lokální byznys, osoby (tým), nabídky, drobečková navigace.
- Titulky a popisy laděné podle stránky a lokality (např. „Pronájem bytů a domů v Karlovarském kraji | Pronájmy Západ“), krátké, aby se v Googlu nezkracovaly.
- Ověření v Google Search Console, Bing Webmaster Tools a Seznam Webmaster (Seznam má v Česku silnou pozici, proto se nevynechal).
- Testovací prostředí má `noindex`; ostrá doména se pro vyhledávače otevřela proměnnou prostředí `SITE_INDEXABLE=1`.
- Lighthouse mobil lokálně: **99 / 100 / 100 / 100** (výkon, přístupnost, osvědčené postupy, SEO) před nasazením, na ostré doméně se ještě ověří přes PageSpeed Insights.

### 5.6 GDPR, bezpečnost, soukromí

- Zásady ochrany osobních údajů napsané podle skutečného fungování webu (zpracovatelé, lhůty mazání, fotky interiérů).
- Zásady cookies; souhlasová lišta se zapne **sama**, pokud se někdy nastaví Google Analytics. Aktuálně se používá měření bez cookies, takže lišta není potřeba.
- Podklady pro smlouvu o zpracování a záznam o činnostech (`docs/GDPR-PODKLADY.md`), seznam nesrovnalostí k vyřešení s právníkem.
- Administrace: přísná **Content-Security-Policy**, knihovny uložené přímo ve webu (žádné skripty z cizích serverů), hlavičky `noindex`, `no-store`, `no-referrer`.
- Databáze: vypnutá veřejná registrace, neveřejné tabulky a úložiště, přístup jen pro dva ověřené účty.

### 5.7 Měření

Po úvaze (Google Analytics s cookie lištou vs. Vercel Web Analytics) zvoleno **Vercel Web Analytics**: bez cookies, bez souhlasu, jednoduché. Google Analytics zůstal jako volitelná možnost přes jednu proměnnou prostředí.

### 5.8 Dokumentace a předání

- `docs/SETUP.md` (zprovoznění), `docs/MAKE.md` (scénáře), `docs/SOFTREAL.md` (napojení), `docs/GDPR.md` a podklady, `docs/PREDANI.md` (přístupy, kdo co platí, co dělat při výpadku), `docs/NAVOD-MAKLERKA.md` (co dělat po e-mailu, práce s administrací, jak označit nabídku pro web), balíček a zprávy pro klientku.

---

## 6. Průběh spolupráce s dodavatelem Softrealu

1. Zjištění, jaký export Softreal nabízí (původně se předpokládal pravidelný odběr celého exportu, nakonec se ukázalo, že správná cesta je webhook, který volá Softreal).
2. Dodavatel poslal návod; **první implementace** byla podle zjednodušeného popisu, po novém návodu se musela část přepsat (kontrola `system` a `channel_id`, přesný tvar odpovědí, zámek podle nabídky, kontrola přesměrování a domény).
3. **Chyba, kterou jsem udělal a opravil:** původně jsem tvrdil, že adresa webhooku musí končit lomítkem. Po přečtení návodu dodavatele se ukázalo, že Softreal následuje přesměrování a lomítko odebírá, takže to nebyl problém. Poučení: radu k cizí integraci vždy ověřit v jejich dokumentaci, než ji klientovi předám.
4. Odchylky od návodu opravené před ostrým provozem: stavový kód 403 místo 401 při špatném secretu, tvar odpovědi u `list`, chybějící parametry `wp=1` a `channel_id` u dotazů na detail makléře a soubor.
5. **Zkouška naostro 3. 12.:** pan Ledvinka poslal zkušební pronájem, ten prošel; zkušební prodej správně skončil tichou chybou. Při kontrole se objevil Horní Slavkov zařazený samostatně, ne pod Sokolov, což vedlo ke třídění **podle okresu**.

---

## 7. Co fungovalo skvěle

- **Webhook + přegenerování místo živé databáze:** rychlý web a jednoduchý provoz. Změna nabídky se na webu projeví za zhruba minutu, což je pro pronájmy více než dost.
- **Atrapa Softrealu a testy** (44 + 9 testů): bylo možné předělat import podle nového návodu, aniž by se něco rozbilo.
- **Skutečná data ukázala věci, které by dokumentace neprozradila** (neshodná plocha, překlepy v datech, region jako okres).
- **Antispam bez tření:** Turnstile v režimu „jen když je potřeba“, plus honeypot a časová past. Formulář se vyzkoušel naostro, funguje.
- **Make pro klienta:** texty e-mailů jde měnit bez programátora; klientka je schválila, upravil se podpis, oslovení a podmínky pro prázdná pole.
- **Dokumentace psaná průběžně:** předání není maraton na konci.

## 8. Co se muselo řešit a opravit (poctivý výčet)

| Problém | Příčina | Řešení |
|---|---|---|
| Odkaz do administrace v e-mailu vedl na `http:///admin/` | Neexistovala proměnná PUBLIC_URL | Výchozí hodnota na ostrou doménu |
| Najetí myší zneviditelnilo text tlačítka (dvakrát, na dvou místech) | Obecné pravidlo pro odkazy v menu přebíjelo barvu tlačítka | Pravidlo s vyšší specifičností pro tlačítko v navigaci; obecně pro tmavé prvky |
| Zastaralý styl po nasazení | Cache prohlížeče | Verzování souborů podle obsahu |
| Vercel odmítl delší limit funkce | Omezení tarifu | Vráceno na výchozí limit, import se vejde do 25 s, dokončení fotek přes denní cron |
| Build selhal na neimportovaném modulu | Chybný import v generátoru | Doplněn import, test na slugifikaci |
| Příliš dlouhé titulky v Googlu | Opakování lokality | Krátké titulky bez zdvojené lokality |
| Tlačítko „Zavolat Soně“ působilo, jako by se volalo AI asistentovi | Jméno v textu tlačítka | Změna na „Zavolejte nám“ |
| Nejednotné zaoblení prvků | Různé hodnoty v různých komponentách | Jedna proměnná 6 px pro tlačítka, karty, pole |
| Chyba „nepodařilo se požádat o indexaci“ u jedné stránky | Přechodný limit v Google Search Console, stránka v pořádku | Zkusit později, ostatní stránky se indexovaly |
| Lighthouse na ostré doméně nešel spustit z prostředí | Omezení oprávnění v prostředí | Nechat na PageSpeed Insights, neobcházet |

## 9. Čísla a fakta použitelná ve studii

Ověřená z repozitáře a průběhu:
- 6 lokalit, 44 + 9 automatických testů, CI při každém pushi.
- Webhook se vejde do 25 sekund, fotky se ověřují kontrolním součtem md5 a zmenšují.
- Mazání po lhůtách 1 / 30 / 90 dnů podle stavu.
- Lighthouse mobil (lokálně): 99 / 100 / 100 / 100.
- Cena projektu 39 000 Kč, platba 50 % předem.
- Doba realizace: 22. 10. – 4. 12. 2026.
- Zkouška se skutečnou nabídkou prošla, nepodporované typy (prodej) skončily kontrolovanou tichou chybou.

**Nemám změřené (nepřikazuj do studie bez měření):** návštěvnost, počet poptávek, počet nabídek od majitelů, pozice ve vyhledávání, skutečný počet odpracovaných hodin. Měření návštěvnosti běží až od zapnutí Vercel Analytics, indexaci je třeba sledovat po týdnu a po měsíci. Tyto výsledky doplň po spuštění, bez nich je studie jen o řešení, ne o dopadu.

## 10. Doporučená struktura případové studie

1. **Výchozí situace a cíl** (odst. 2): jedna věta o klientovi, tři čísla o cíli.
2. **Proč ne obvyklé řešení** (odst. 3): WordPress vs. statický web, ruční přepisování vs. webhook.
3. **Jak to funguje, jedním obrázkem:** Softreal → webhook → Supabase → Deploy Hook → web; formulář → serverová funkce → Make → e-mail + tabulka + administrace. Doporučuji nakreslit jako jednoduchý diagram.
4. **Tři největší výzvy a jejich řešení:** (a) skutečná data se lišila od dokumentace, (b) fotky z telefonu a limit 25 s, (c) GDPR u formuláře s fotkami interiérů.
5. **Výsledek:** po 3 měsících doplň čísla (poptávky, nabídky, indexace, čas ušetřený makléřkám).
6. **Poučení pro další projekty:** zkouška se skutečnými daty co nejdřív, atrapa cizího systému pro testy, dokumentace během práce, měření od prvního dne.
7. **Co by klient řekl:** získej krátký citát od klientky nebo od pana Ledvinky po spuštění; bez souhlasu klienta neuváděj jméno, fotky ani výsledky.

## 11. Co zbývá dodělat (kontext pro studii)

Aby byla studie pravdivá k datu vzniku, je potřeba vědět, co v době psaní ještě otevřené je: doplnění obsahu od klientky (reference, nájmy u lokalit, autentické fotky), zapnutí zobrazení makléřů na webu ve Softrealu, právní kontrola GDPR a smlouva o zpracování (zatím odložené), zaškolení makléřky a převod účtů, firemní profily (Google Business Profile, Firmy.cz), zpětný odkaz z hlavního webu a pozdější přechod z tarifu Vercel Hobby na Pro (Hobby je podle podmínek určený pro nekomerční použití, což je třeba před ostrým komerčním provozem vyřešit).

## 12. Na co si dát pozor před zveřejněním studie

- **Souhlas klienta** se jménem, fotkami, čísly a názvem Softrealu.
- Neuváděj přístupové údaje, adresy webhooků, názvy interních proměnných ani e-maily.
- Fakta o klientovi (roky na trhu, počty obchodů) uváděj tak, jak je potvrdil sám klient.
- Výsledky (poptávky, návštěvnost) piš jen s daty, nikdy odhadem.
- Pokud nabízíš službu finančním poradcům (tvoje cílová skupina): stejný vzorec platí, **web přijme poptávku, ověří ji, zapíše ji a pošle ji správné osobě, bez ruční práce, s ohledem na GDPR**. Zobecni to na „co by to znamenalo pro poradce“ (formulář na podklady, automatický e-mail, administrace, mazání po lhůtách).
