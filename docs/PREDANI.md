# Předávací dokument

Souhrn pro předání provozu. Hodnoty s `…` se doplní při předání. **Hesla a klíče sem nepište**, patří do správce hesel.

## Z čeho web stojí a kdo to platí
| Služba | K čemu | Účet / vlastník | Tarif a limity |
|---|---|---|---|
| Vercel | hosting webu a funkcí, denní mazání, sestavení webu po změně nabídky | … (účet správce webu) | Zatím tarif Hobby (limit asi 100 nasazení za den, určen pro nekomerční použití). **Pro komerční provoz přejít na Pro** a tehdy přidat cron každých 5 minut, viz `docs/SOFTREAL.md` |
| Supabase | databáze podkladů, fotky, přihlášení do administrace (EU, Irsko) | … | zdarma stačí; projekt se při neaktivitě 7 dní pozastavuje, viz níže |
| Make | e-maily o poptávkách, potvrzení zájemci, zápis do tabulky | … | zdarma: 2 aktivní scénáře (A a B), omezený počet operací. Napojení Softrealu Make nepotřebuje, běží přímo ve webu |
| Cloudflare Turnstile | ochrana formulářů před boty | … | zdarma |
| Google (tabulka, Gmail) | záloha poptávek, odesílání | alfaestate@alfaestate.info | – |
| Doména pronajmyzapad.cz | adresa webu (hlavní adresa bez www, www se přesměruje) | … | cca … Kč/rok |
| Softreal | zdroj nabídek (webhook volá `https://pronajmyzapad.cz/api/softreal`, heslo je ve Vercelu v `SOFTREAL_SECRET`) | klientka | případný poplatek za export hradí klientka |
| Google Workspace | e-mailová schránka alfaestate@alfaestate.info (odesílá i e-maily z webu přes Make) | klientka | **platba musí být aktivní**, jinak přestane fungovat Gmail i odesílání z webu |

## Kde co je
- Kód: GitHub repozitář (zatím veřejný), na Vercel se nasazuje větev `claude/clever-pasteur-uivxnk` (Production Branch ve Vercelu, případně přejmenovat na `main`). Sestavení: `python3 tools/build.py`.
- Nastavení (proměnné prostředí) ve Vercelu: viz `docs/SETUP.md`. Make: `docs/MAKE.md`. Softreal: `docs/SOFTREAL.md`. GDPR: `docs/GDPR.md`.
- Administrace: `/admin/`. Účty se zakládají jen v Supabase (Authentication → Users), veřejná registrace je vypnutá.

## Provoz: co hlídat
- **Supabase pozastavení:** zdarma tarif pozastaví projekt po týdnu bez aktivity. Pravidelné mazání (cron) i formuláře aktivitu tvoří, ale při dlouhé pauze zkontrolujte Dashboard. Pro jistotu lze přejít na Pro.
- **Make:** pokud scénáře skončí chybou, Make pošle upozornění. Neúspěšné běhy: Make → Scenarios → History. Nedoručené podklady jsou i tak v administraci (označení „e-mail neodešel“).
- **Dostupnost:** doporučuji bezplatný hlídač (např. UptimeRobot) na úvodní stranu a `/api/poptavka` (očekává odpověď 405 na GET).
- **Certifikát a doména:** obnovení domény každý rok, Vercel spravuje HTTPS sám.

## Při výpadku
| Co nejede | Co to znamená | Co dělat |
|---|---|---|
| Formulář podkladů hlásí chybu | funkce nebo Supabase | Vercel → Logs; Supabase Dashboard (pozastaveno?) |
| Poptávka nepřišla e-mailem | Make | Make History; zájemce má kontakt na telefonu uvedený na webu |
| Nabídky na webu zastaralé | sestavení nebylo spuštěno | Vercel → Redeploy; zkontrolovat export Softrealu |
| Chrome hlásí „Nebezpečné“ | nová subdoména vercel.app | po připojení vlastní domény zmizí; případně žádost o přehodnocení v Google Search Console |

## Náklady (orientačně, doplnit podle aktuálních ceníků)
Vercel Pro, doména, případně Make vyšší tarif a Supabase Pro. Zdarma: Turnstile, Google.

## Vyhledávače a měření
- Web je spuštěný pro indexaci (`SITE_INDEXABLE=1` ve Vercelu). Ověření je hotové v Google Search Console, Bing Webmaster Tools a Seznam Webmaster, sitemapa `https://pronajmyzapad.cz/sitemap.xml` je odeslaná.
- Ověřovací meta tag Seznamu je v kódu (`tools/build.py`, proměnná `SEZNAM_SITE_VERIFICATION`), Googlu a Bingu přes DNS.
- Co hlídat po spuštění: po týdnu a po měsíci v Search Console zkontrolovat počet indexovaných stránek a chyby. Pro dotaz „Mám zájem“ i podklady od majitelů sledovat tabulku Google.
- Měření návštěvnosti zatím není nastavené (Vercel Web Analytics nebo Google Analytics 4 s cookie lištou, rozhodnutí čeká).

## Zbývá před předáním
Viz Notion „Plán postupu v2“ (aktuální stav úkolů).
