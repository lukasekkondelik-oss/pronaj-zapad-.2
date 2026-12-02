# Softreal Web Exporter: napojení webu

Realitní kancelář může posílat nabídky ze Softrealu na vlastní web, ať je ve WordPressu, nebo na míru. Návod má dvě
části:

1. **Export nabídek** je základ. Na webu stačí nastavit **jediný údaj, exportní heslo**.
2. **Dotazy z webu** jsou nepovinné rozšíření. Web posílá dotazy z formulářů zpátky do Softrealu.

Pole nabídky, testy a časté chyby jsou na konci. Návod jde použít i jako zadání pro AI, přiložte k němu
ale i přehled polí. Adresy webu, hesla i klíče
v něm jsou vymyšlené.

## 1. část: export nabídek

### Jak to funguje

Vždycky začíná Softreal, web jen odpovídá:

1. Makléř v Softrealu vystaví nabídku na web, stejně jako na realitní server.
2. **Softreal zavolá web** a pošle mu heslo, číslo nabídky a adresu, odkud si ji má stáhnout.
3. **Web si nabídku a fotky stáhne**, uloží a odpoví.

### Co nastavit

1. **Vývojář** připraví na webu adresu pro volání, třeba `https://www.example.com/api/softreal`, a řekne ji klientovi.
2. **Klient** v Softrealu otevře **Nástroje → Exporty** a v okénku „Vlastní web s daty ze Softrealu“ zapne export.
   Vyplní adresu webu, vygeneruje exportní heslo a bezpečně ho předá vývojáři. Když okénko nevidí, pomůže mu podpora
   Softrealu.
3. **Vývojář** uloží heslo na server webu (třeba jako `SOFTREAL_SECRET`), ne do prohlížeče ani do repozitáře.
4. **Klient** klikne na **Otestovat spojení** a vystaví první nabídku.

**Nic dalšího se na webu nenastavuje.** Všechno ostatní dostane web v každém volání.

### Volání a odpovědi

Softreal volá adresu webu metodou `GET` (když už v adrese je `?`, připojí parametry přes `&`):

```
https://www.example.com/api/softreal?system=aHR0cHM6Ly9zMS5zeXN0ZW0uc29mdHJlYWwuY3ova2FuY2VsYXI=&channel_id=1001&secret=0123456789abcdef0123456789abcdef&softrealAction=add&id=1234
```

| Parametr | Význam |
|---|---|
| `secret` | exportní heslo, **ověřte ho jako první** |
| `softrealAction` | `add`, `delete` nebo `list` |
| `id` | číslo nabídky nebo projektu, u `list` chybí |
| `system` | adresa Softrealu v base64, odtud si web nabídku stáhne |
| `channel_id` | číslo webu v Softrealu, web ho jen opíše do adresy pro stažení nabídky |

U `delete` může přijít i `status` (stav nabídky jako `sr_status`), web ho nepotřebuje.

| Akce | Co má web udělat | Odpověď |
|---|---|---|
| `add` | nabídku stáhnout a uložit, **když už ji má, přepsat ji** | `{"ok":true,"url":"https://www.example.com/nabidka/1234"}` |
| `delete` | nabídku smazat nebo skrýt, už nesmí být ani v `list` | `{"ok":true}`, i když na webu není |
| `list` | vrátit čísla všech nabídek, které na webu ze Softrealu jsou | `{"list":["1234","1235"]}`, bez nabídek `{"list":[]}` |
| chyba | nic neměnit | HTTP 4xx nebo 5xx a `{"error":"Nabídka nemá cenu."}` |

- **Úspěch má vždy HTTP 200**, ne 201 ani 204. Tělo je vždy JSON objekt (`{…}`), ne jen `true` nebo text, a nesmí jít
  do cache (`Cache-Control: no-store`).
- **`url`** je adresa nabídky na webu. Když jich má víc, pošlete pole, třeba `["https://…/cs/1234","https://…/en/1234"]`.
- **`error` uvidí makléř.** Napište česky, co má opravit (do 255 znaků), bez hesla a technických podrobností. Chybu
  vždy pošlete s chybovým kódem a nikdy s ní neposílejte `ok`. Hodí se 400 (chybný požadavek), 401 (špatné heslo),
  422 (chyba v nabídce), 502 (ze Softrealu nejde stahovat) a 500 (chyba webu).
- **Nabídku, kterou web schválně nebere** (třeba projekt), potvrďte jako `{"ok":true,"silent":true}`. Pokud ji web
  ještě má z dřívějška, nejdřív ji odstraňte. Při chybě `silent` neposílejte, makléř by se o ní nedozvěděl.
- **Seznam musí být přesný.** Nabídky, které Softreal na tomto webu nemá vystavené, může naplánovat ke smazání.
  Vracejte jen čísla ze Softrealu, bez ukázkových a ručně přidaných nabídek. Při chybě vraťte HTTP 500, ne neúplný seznam.
- **Volání trvá nejvýš 60 sekund** včetně stažení fotek a odpověď má nejvýš 500 kB. Víc nabídek posílá Softreal
  postupně.
- **Stejné volání může přijít vícekrát**, nabídku proto nesmí zdvojit. Když web na `add` neodpoví nebo vrátí HTTP 200
  bez `ok`, Softreal ho zavolá celkem nejvýš 4×. Další pokus může přijít, i když první ještě běží. **Stejnou nabídku
  proto zpracovávejte jen jednou najednou.** Pro `add` i `delete` použijte stejný zámek podle `id`, od začátku volání
  (ještě před stažením XML) až do uložení nebo smazání. **Po chybě už export sám znovu nespustí**, ani když je
  automatický. Musí to udělat makléř.

### Stažení nabídky

Základ adresy získáte dekódováním `system` z base64, třeba `https://s1.system.softreal.cz/kancelar`. Část za doménou
(tady `/kancelar`) nevynechávejte. Za základ přidejte:

| Co | Adresa za základem |
|---|---|
| nabídka (XML) | `/softreal/publicExportNemovitosti/detail?wp=1&nocache=1&channel_id=<channel_id>&export_id=<id>` |
| fotka (JPEG) | `/softreal/publicExportNemovitosti/file?raw=1&export_id=<export_id fotky z XML>` |
| makléř (XML) | `/softreal/publicExportNemovitosti/users_detail?wp=1&export_id=<user_id z XML>` |

- **`channel_id` potřebuje jen nabídka.** Hodnoty v adrese zakódujte (`rawurlencode()`, `encodeURIComponent()`).
- **`wp=1` nevynechávejte**, jinak přijdou jiná nebo prázdná data. `nocache=1` zajistí aktuální nabídku.
- Když Softreal nabídku na tomto webu nemá, vrátí **HTTP 200 a prázdné `<data>`**. Odpovězte chybou a uloženou nabídku
  nechte beze změny.
- Makléř má pole přímo v `<row>` jako nabídka. Když v Softrealu nemá zapnuté zobrazení na webu, je `<data>` prázdné. U systémového účtu přijde místo
  XML text. Nabídku i tak uložte, jen bez makléře.

Zkrácená ukázka nabídky:

```xml
<?xml version="1.0" encoding="utf-8"?>
<database>
  <data>
    <row>
      <job_number_prefix>N</job_number_prefix>
      <job_number>1234</job_number>
      <user_id>12</user_id>
      <caption>Prodej bytu 3+kk</caption>
      <public_description>Světlý byt &amp;amp; velký balkon.</public_description>
      <price>8900000</price>
      <price_currency_id>1</price_currency_id>
      <xitems>
        <data>
          <row>
            <property_name>sr_flat_kind</property_name>
            <property_label>Dispozice bytu</property_label>
            <property_value>4</property_value>
          </row>
          <row>
            <property_name>sr_flat_kind_name</property_name>
            <property_label>Dispozice bytu</property_label>
            <property_value>3+kk</property_value>
          </row>
        </data>
      </xitems>
      <checkboxes>
        <data>
          <row>
            <property_name>other_3</property_name>
            <property_label>Další nebytové prostory: Bazén</property_label>
            <property_value>1</property_value>
          </row>
        </data>
      </checkboxes>
      <images>
        <data>
          <row>
            <sequence_order>1</sequence_order>
            <export_id>softreal_example12341U1567</export_id>
            <caption>Kuchyně s jídelnou</caption>
            <media_id>567</media_id>
            <room_type>5</room_type>
          </row>
        </data>
      </images>
      <videos>
        <data>
          <row>
            <sequence_order>1</sequence_order>
            <path>https://s1.system.softreal.cz/kancelar/softreal/vid/uploads/1234_1.mp4</path>
            <media_id>89</media_id>
          </row>
        </data>
      </videos>
    </row>
  </data>
</database>
```

XML čtěte parserem bez načítání externích entit. Význam polí je v kapitole Pole nabídky.

### Uložení nabídky

- **Nejdřív všechno stáhněte a až pak nabídku přepište.** Při chybě tak na webu zůstane předchozí verze.
- **Fotky** uložte na web a řaďte je podle `sequence_order`. Stahujte jich víc najednou (třeba 4). Poznáte je podle
  `export_id`, ne podle `media_id`: stejné nestahujte znovu, **po změně `export_id` fotku stáhněte znovu**. Fotku s odpovědí 404 vynechte. **Při jiné chybě, nebo když soubor není JPEG, vraťte chybu celého `add`**,
  jinak by nabídka zůstala bez fotek. Fotky, které už v XML nejsou, smažte až po uložení nabídky.
- **Videa** neukládejte, přehrajte je přímo z adresy `path` (jen `https://` na doméně `softreal.cz`).
- **Projekty:** projekt (`D`, `DF`) i budova (`C`) přijdou samostatně. Jednotka má jejich číslo v `parent_id` a **může
  přijít dřív**. Uložte ji i bez nich a propojte je až při zobrazení. Chybu kvůli tomu nevracejte, jednotka by na webu
  zůstala chybět. Smazání projektu nemá smazat jednotky.
- **Makléř:** údaje stáhněte při každém `add`, chyba stažení kromě 404 je chyba celého `add`. Hlavní pole jsou `firstname`, `surname`, `degree` a `degree_after`
  (tituly před a za jménem), `phone_main`, `email`, `function`, `description`, `photo` (JPEG v base64) a `is_valid`.
  Makléře s `is_valid` 0 nezobrazujte.

### Bezpečnost

- **Používejte HTTPS** a do Softrealu zadejte konečnou adresu bez přesměrování. Musí být veřejná, na portu 80 nebo 443
  a bez přihlašovacích údajů, jinou Softreal nezavolá. Heslo je v adrese, proto parametr
  `secret` vynechte z logů webu, CDN i monitoringu.
- **Heslo porovnejte v konstantním čase** (`hash_equals()`, `timingSafeEqual()`). Když na webu není nastavené,
  odmítněte všechna volání.
- **Stahujte jen z `https://` adres na doméně `softreal.cz` a jejích subdoménách.** Kontrolujte celou adresu, aby
  neprošlo třeba `softreal.cz.utok.example`. Přesměrování nepovolte. Pevnou adresu kanceláře si neukládejte, může se
  změnit, když se kancelář přesune na jiný server.
- Při stahování nastavte časový limit a největší velikost, u fotek a makléře třeba 10 MB. Hlídejte i celkový čas a po
  50 sekundách vraťte chybu. U fotky ověřte, že je to obrázek JPEG.
- **Zobrazte jen pole, která jste si vybrali.** Feed posílá skoro všechny vyplněné údaje nabídky a heslo nevyžaduje.
- Texty escapujte. Popis může obsahovat HTML: povolte jen bezpečné značky, nebo ho vypište jako text.
- **U adres videí a virtuálních prohlídek escapování nestačí.** Do odkazu nebo `iframe` pusťte jen `https://` adresu
  na doméně dané služby, třeba `my.matterport.com` nebo `kuula.co`. Doménu nView ověřte u klienta. U YouTube z celé
  adresy nejdřív vyberte ID. Video vložte, jen když ID má přesně 11 znaků `A-Z`, `a-z`, `0-9`, `_` nebo `-`, a adresu
  sestavte sami.

### Příklad: PHP

Stačí PHP 7.4 s rozšířeními cURL a SimpleXML. Podle svého webu doplňte tři funkce:

- `saveOffer(SimpleXMLElement $offer, string $baseUrl)` uloží nabídku i fotky a vrátí její adresu na webu. Když web
  nabídku schválně nebere, odstraní její starou kopii a vrátí `null`. Chybu, kterou má opravit makléř, pošle jako
  `throw new SoftrealException('Nabídka nemá cenu.', 422)`.
- Fotky stáhne přes `softrealDownload()`. Ta stahuje po jedné. Pro víc fotek najednou použijte `curl_multi` se stejným
  nastavením.
- `deleteOffer(string $id)` nabídku smaže. Když na webu není, nic neudělá.
- `listOfferIds()` vrátí čísla nabídek ze Softrealu, každé jednou.

```php
<?php
class SoftrealException extends Exception
{
}

/** Základ adresy Softrealu z parametru system: jen HTTPS na doméně softreal.cz. */
function softrealBaseUrl(string $system): ?string
{
    $url = rtrim((string) base64_decode($system, true), '/');

    return preg_match('~\Ahttps://([a-z0-9-]+\.)*softreal\.cz(/[A-Za-z0-9_-]+)*\z~', $url) === 1 ? $url : null;
}

/** Stáhne soubor bez přesměrování. Pro 404 vrátí null, u jiné chyby vyhodí výjimku. */
function softrealDownload(string $baseUrl, string $action, array $params, int $maxBytes): ?string
{
    $body = '';
    $ch = curl_init($baseUrl . '/softreal/publicExportNemovitosti/' . $action . '?' . http_build_query($params));
    curl_setopt_array($ch, [
        CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
        CURLOPT_CONNECTTIMEOUT => 5,
        CURLOPT_TIMEOUT => 20,
        CURLOPT_WRITEFUNCTION => static function ($ch, string $chunk) use (&$body, $maxBytes): int {
            $body .= $chunk;

            return strlen($body) <= $maxBytes ? strlen($chunk) : 0;
        },
    ]);
    $ok = curl_exec($ch);
    $status = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);

    if ($ok !== false && $status === 404) {
        return null;
    }
    if ($ok === false || $status !== 200) {
        throw new SoftrealException('Data ze Softrealu se nepodařilo stáhnout.');
    }

    return $body;
}

function softrealOffer(string $baseUrl, string $channelId, string $id): SimpleXMLElement
{
    $xml = softrealDownload($baseUrl, 'detail', [
        'wp' => 1, 'nocache' => 1, 'channel_id' => $channelId, 'export_id' => $id,
    ], 5 * 1024 * 1024);
    libxml_use_internal_errors(true);
    $document = simplexml_load_string((string) $xml, SimpleXMLElement::class, LIBXML_NONET);
    $offer = $document === false ? null : ($document->data->row[0] ?? null);
    if ($offer === null || (string) $offer->job_number !== $id) {
        throw new SoftrealException('Softreal nabídku pro tento web nevrátil.');
    }

    return $offer;
}

/** Zpracuje volání a vrátí [HTTP kód, data odpovědi]. */
function softrealHandle(array $query, string $expectedSecret): array
{
    $param = static function (string $name) use ($query): string {
        return is_string($query[$name] ?? null) ? $query[$name] : '';
    };
    if ($expectedSecret === '' || !hash_equals($expectedSecret, $param('secret'))) {
        return [401, ['error' => 'Neplatné heslo.']];
    }

    $action = $param('softrealAction');
    $id = $param('id');
    try {
        if ($action === 'list') {
            return [200, ['list' => array_map('strval', array_values(listOfferIds()))]];
        }
        if (!in_array($action, ['add', 'delete'], true) || preg_match('/\A[1-9][0-9]{0,9}\z/', $id) !== 1) {
            return [400, ['error' => 'Neznámá akce nebo chybí číslo nabídky.']];
        }
        // tady získejte zámek podle $id, společný pro add i delete, a uvolněte ho až po uložení nebo smazání (finally)
        if ($action === 'delete') {
            deleteOffer($id);

            return [200, ['ok' => true]];
        }
        $baseUrl = softrealBaseUrl($param('system'));
        if ($baseUrl === null) {
            return [400, ['error' => 'Neplatná adresa Softrealu.']];
        }

        $url = saveOffer(softrealOffer($baseUrl, $param('channel_id'), $id), $baseUrl);

        return [200, $url === null ? ['ok' => true, 'silent' => true] : ['ok' => true, 'url' => $url]];
    } catch (SoftrealException $e) {
        return [$e->getCode() ?: 502, ['error' => $e->getMessage()]];
    } catch (Throwable $e) {
        error_log('Softreal ' . $action . ' ' . $id . ': ' . get_class($e) . ' ' . $e->getMessage());

        return [500, ['error' => 'Nabídku se na webu nepodařilo zpracovat.']];
    }
}
```

Na adrese pro volání pak stačí:

```php
ini_set('display_errors', '0'); // vypsané varování by rozbilo JSON i kód odpovědi
[$status, $data] = softrealHandle($_GET, (string) getenv('SOFTREAL_SECRET'));
http_response_code($status);
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
```

Pole z `xitems` nebo `checkboxes` načte tahle funkce. Na stránce vypište jen ta, která jste si vybrali:

```php
function softrealFields(SimpleXMLElement $offer, string $section): array
{
    $fields = [];
    foreach ($offer->{$section}->data->row ?? [] as $row) {
        $fields[(string) $row->property_name] = (string) $row->property_value;
    }

    return $fields;
}

$status = softrealFields($offer, 'xitems')['sr_status'] ?? null;
```

### Příklad: WordPress

Do pluginu webu vložte funkce z příkladu PHP a přidejte adresu pro volání. Do Softrealu se pak zadá
`https://www.example.com/wp-json/softreal/v1/export`. Heslo ověřuje `softrealHandle()`, adresa proto může být veřejná.

```php
add_action('rest_api_init', static function (): void {
    register_rest_route('softreal/v1', '/export', [
        'methods' => 'GET',
        'permission_callback' => '__return_true',
        'callback' => static function (WP_REST_Request $request): WP_REST_Response {
            $secret = defined('SOFTREAL_SECRET') ? (string) SOFTREAL_SECRET : '';
            [$status, $data] = softrealHandle($request->get_query_params(), $secret);

            return new WP_REST_Response($data, $status, ['Cache-Control' => 'no-store']);
        },
    ]);
});
```

Heslo (`SOFTREAL_SECRET`) nastavte ve `wp-config.php`. Číslo nabídky uložte k příspěvku, aby ho další `add` přepsal.
Adresu vyřaďte z cache a v bezpečnostním pluginu ji povolte.

### Příklad: TypeScript

Ukázka pro Node.js, třeba jako route handler v Next.js. Doplňte `saveOffer()`, `deleteOffer()` a `listOfferIds()`.
`saveOffer()` dostane text XML a musí ověřit, že `job_number` odpovídá `id`. Vrátí adresu nabídky, nebo `null`, když ji
web schválně nebere a starou kopii odstranil. Fotky v ní načtěte taky přes `readLimited()`. Chybu pro makléře pošlete
jako `throw new SoftrealError('Nabídka nemá cenu.', 422)`.

```ts
import { createHash, timingSafeEqual } from 'node:crypto';

class SoftrealError extends Error {
	status: number;

	constructor(message: string, status = 502) {
		super(message);
		this.status = status;
	}
}

const json = (data: unknown, status = 200) =>
	Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });

const digest = (value: string) => createHash('sha256').update(value).digest();

const isAuthorized = (secret: string) => {
	const expected = process.env.SOFTREAL_SECRET ?? '';

	return expected !== '' && timingSafeEqual(digest(secret), digest(expected));
};

// Základ adresy Softrealu: jen HTTPS na doméně softreal.cz
const getBaseUrl = (system: string): string | null => {
	const url = Buffer.from(system, 'base64').toString('utf8').replace(/\/+$/, '');

	return /^https:\/\/([a-z0-9-]+\.)*softreal\.cz(\/[A-Za-z0-9_-]+)*$/.test(url) ? url : null;
};

// Načte odpověď, jen když není větší než maxBytes
async function readLimited(response: Response, maxBytes: number): Promise<Buffer> {
	const reader = response.body!.getReader();
	const chunks: Uint8Array[] = [];
	for (let size = 0; ; ) {
		const { done, value } = await reader.read();
		if (done) {
			return Buffer.concat(chunks);
		}
		size += value.length;
		if (size > maxBytes) {
			await reader.cancel();
			throw new Error('Response is too large');
		}
		chunks.push(value);
	}
}

async function fetchOffer(baseUrl: string, channelId: string, id: string): Promise<string> {
	const params = new URLSearchParams({ wp: '1', nocache: '1', channel_id: channelId, export_id: id });
	try {
		const response = await fetch(`${baseUrl}/softreal/publicExportNemovitosti/detail?${params}`, {
			redirect: 'error',
			cache: 'no-store',
			signal: AbortSignal.timeout(20_000),
		});
		if (response.status === 200 && response.body) {
			return (await readLimited(response, 5 * 1024 * 1024)).toString('utf8');
		}
	} catch {
		// vypršel čas, přesměrování, chyba spojení nebo moc velká odpověď
	}
	throw new SoftrealError('Data ze Softrealu se nepodařilo stáhnout.');
}

export async function GET(request: Request): Promise<Response> {
	const { searchParams } = new URL(request.url);
	const param = (name: string) => searchParams.get(name) ?? '';
	const action = param('softrealAction');
	const id = param('id');

	if (!isAuthorized(param('secret'))) {
		return json({ error: 'Neplatné heslo.' }, 401);
	}
	try {
		if (action === 'list') {
			return json({ list: (await listOfferIds()).map(String) });
		}
		if (!['add', 'delete'].includes(action) || !/^[1-9][0-9]{0,9}$/.test(id)) {
			return json({ error: 'Neznámá akce nebo chybí číslo nabídky.' }, 400);
		}
		// tady získejte zámek podle id, společný pro add i delete, a uvolněte ho až po uložení nebo smazání (finally)
		if (action === 'delete') {
			await deleteOffer(id); // v pořádku i tehdy, když nabídka na webu není

			return json({ ok: true });
		}
		const baseUrl = getBaseUrl(param('system'));
		if (baseUrl === null) {
			return json({ error: 'Neplatná adresa Softrealu.' }, 400);
		}
		const xml = await fetchOffer(baseUrl, param('channel_id'), id);

		const url = await saveOffer(id, xml, baseUrl);

		return json(url === null ? { ok: true, silent: true } : { ok: true, url });
	} catch (error) {
		if (error instanceof SoftrealError) {
			return json({ error: error.message }, error.status);
		}
		console.error('Softreal', action, id, error instanceof Error ? error.message : 'unknown error');

		return json({ error: 'Nabídku se na webu nepodařilo zpracovat.' }, 500);
	}
}
```

### Web s více napojeními

Tohle řešte, jen když na jednu adresu webu posílá nabídky víc kanceláří nebo víc webů nastavených v Softrealu, třeba
hlavní web a web pobočky. Ukázky v návodu jsou pro jedno napojení.

**Každé napojení musí mít jiné heslo.** Podle něj web pozná, o které jde, a ukládá nabídky pod jeho vlastním stálým
názvem, třeba `kancelar-a`. Nabídku pak všude hledejte podle názvu napojení a `id`: v `add`, `delete` i u vazby na projekt.
V `list` vracejte jen nabídky daného napojení. Samotné číslo nestačí, dvě kanceláře můžou mít nabídku se stejným
číslem. Název zůstává stejný, i když se změní heslo nebo se kancelář přesune na jiný server.

## 2. část: dotazy z webu (nepovinné)

Dotaz z formuláře u nabídky může web poslat do Softrealu, kde se uloží mezi reakce. Kancelář bez zapnutých reakcí ho
uvidí jen v historii nabídky.

### Co nastavit u dotazů

Klient v Softrealu otevře u webu **Dotazy z webu** a bezpečně předá vývojáři dva údaje. Vývojář je uloží **jen na
server webu**:

| Údaj | Příklad | Nastavení v ukázce |
|---|---|---|
| Adresa pro dotazy | `https://s1.system.softreal.cz/kancelar/softreal/publicExportWordpress/response?channel_id=1001` | `SOFTREAL_RESPONSE_URL` |
| Klíč pro dotazy | 64 znaků | `SOFTREAL_RESPONSE_KEY` |

U webu s více napojeními použijte vždy adresu a klíč **toho napojení, ze kterého nabídka přišla**. Jinak by dotaz mohl
skončit u jiné kanceláře.

Adresu použijte celou a beze změny, `channel_id` v ní už je. Klíč není exportní heslo. **Po změně exportního hesla se
změní i klíč** a po přesunu kanceláře na jiný server adresa. Klient pak vývojáři předá nové údaje.

### Postup

1. Web zkontroluje formulář, captchu a limit odeslání.
2. **Dotaz si uloží**, přidělí mu `request_id` a **pošle e-mail** makléři nebo kanceláři. Návštěvníkovi odpoví hned.
3. **Server webu** na pozadí pošle dotaz do Softrealu, nikdy to nedělá prohlížeč. Počká nejvýš 15 sekund.
4. Při výpadku to zkusí později se **stejným** `request_id`, třeba po 1, 5 a 30 minutách a pak po několika hodinách.
   Po 3 dnech přestane a zapíše chybu.

> **E-mail o dotazu posílá web, ne Softreal.** Pošlete ho i tehdy, když Softreal neodpovídá. Některé kanceláře mají
> v Softrealu vlastní e-maily nebo SMS k reakcím. Zeptejte se na to předem, ať nechodí dvakrát.

Obecné dotazy, které nejsou k nabídce, do Softrealu neposílejte. Souhlas se zpracováním údajů uloží web, Softreal ho
neeviduje.

### Odeslání dotazu

```
POST <adresa pro dotazy>
Authorization: Bearer <klíč pro dotazy>
Content-Type: application/json

{
  "request_id": "6f1c2f0e-6c0b-4d0e-9a53-0c1c5d1f7a11",
  "product_id": 1234,
  "name": "Jana Nováková",
  "email": "jana@example.com",
  "phone": "+420 777 123 456",
  "message": "Mám zájem o prohlídku.",
  "page_url": "https://www.example.com/nabidka/1234"
}
```

| Pole | Pravidla |
|---|---|
| `request_id` | povinné, 1 až 64 znaků: **malá** písmena `a-z`, číslice, `_` a `-`, ne samotná `0`. Hodí se UUID malými písmeny. Při opakování stejného dotazu se nemění. |
| `product_id` | povinné, číslo nabídky nebo projektu (`job_number` z XML) |
| `email`, `phone` | **aspoň jedno je povinné.** E-mail může mít 128 znaků, telefon 64. Bez e-mailu musí telefon obsahovat číslici. |
| `name`, `message` | nepovinné, nejvýš 128 a 5 000 znaků |
| `page_url` | nepovinná adresa stránky s `http://` nebo `https://`, nejvýš 2 048 znaků |
| `test` | nepovinné. `true` jen ověří klíč, nabídku a údaje, **nic neuloží**. |

Texty včetně telefonu posílejte jako text, ne jako číslo. Nevyplněné nepovinné pole vynechte, nebo pošlete jako `""`.
Tělo je JSON v UTF-8 a má nejvýš 32 kB, proto v něm znaky mimo ASCII nepřevádějte na `\uXXXX`.

| Odpověď | Co udělá web |
|---|---|
| 200 a `{"ok":true,"id":567}` nebo `{"ok":true,"duplicate":true}` | hotovo, u `duplicate` byl dotaz uložený už dřív |
| 200 a `{"ok":true,"test":true}` | test prošel, nic se neuložilo |
| 200 s jiným obsahem, třeba HTML | uložení není potvrzené, zkusit později se stejným `request_id` |
| 401 | zastavit odesílání a upozornit správce webu: chybný klíč nebo adresa. **Po opravě poslat dotazy znovu se stejným `request_id`**, jinak se do Softrealu nedostanou. |
| 400, 404, 405, 413, 422 a jiné kódy | neopakovat a zapsat chybu i s textem z `error`, u 404 nabídka na tomto webu není |
| 429, 5xx, vypršený čas nebo chyba spojení | zkusit později, počkat aspoň počet sekund z `Retry-After`, pokud přišlo. Po 429 počkat i s ostatními dotazy. |

Chyba má text v `error`, je pro vývojáře, ne pro návštěvníka. Limit je 100 nových dotazů za hodinu na web, opakované
a testovací se nepočítají. Dotaz jde poslat i po chybě exportu nebo po vypnutí exportu.

### Příklad: odeslání ve WordPressu

Spouštějte na pozadí, třeba přes WP-Cron nebo Action Scheduler. V `$lead` je uložený dotaz i s `request_id`, třeba
z `wp_generate_uuid4()`. Adresu a klíč nastavte ve `wp-config.php`. Výsledek uložte k dotazu. `znovu`
naplánujte nejdřív za vrácený počet sekund. Po `limit` počkejte stejně dlouho i s ostatními dotazy. `hotovo`
a `chyba` už neposílejte. Po `klic` upozorněte správce webu
a po opravě klíče nebo adresy pošlete tyto dotazy znovu.

```php
/** Pošle dotaz a vrátí [výsledek, za kolik sekund to nejdřív zkusit znovu]. */
function softreal_send_lead(array $lead): array
{
    $response = wp_remote_post(SOFTREAL_RESPONSE_URL, [
        'timeout' => 15,
        'redirection' => 0,
        'headers' => [
            'Authorization' => 'Bearer ' . SOFTREAL_RESPONSE_KEY,
            'Content-Type' => 'application/json',
        ],
        'body' => wp_json_encode([
            'request_id' => $lead['request_id'],
            'product_id' => (int) $lead['product_id'],
            'name' => $lead['name'],
            'email' => $lead['email'],
            'phone' => $lead['phone'],
            'message' => $lead['message'],
            'page_url' => $lead['page_url'],
        ], JSON_UNESCAPED_UNICODE),
    ]);
    if (is_wp_error($response)) {
        return ['znovu', 60];
    }

    $status = (int) wp_remote_retrieve_response_code($response);
    $data = json_decode(wp_remote_retrieve_body($response), true);
    $isSaved = is_array($data) && ($data['ok'] ?? null) === true
        && (isset($data['id']) || ($data['duplicate'] ?? null) === true);
    if ($status === 200 && $isSaved) {
        return ['hotovo', 0];
    }
    // 200 bez platné odpovědi pošle třeba proxy při výpadku, uložení není potvrzené
    if ($status === 200 || $status === 429 || $status >= 500) {
        $wait = max(60, (int) wp_remote_retrieve_header($response, 'retry-after'));

        return [$status === 429 ? 'limit' : 'znovu', $wait];
    }
    $error = is_array($data) && is_string($data['error'] ?? null) ? $data['error'] : '';
    error_log('Softreal dotaz ' . $lead['request_id'] . ': HTTP ' . $status . ' ' . $error);

    return [$status === 401 ? 'klic' : 'chyba', 0];
}
```

## Pole nabídky

Pole podle typu nabídky jsou v [přehledu polí](https://s2.system.softreal.cz/alfa/softreal/publicExportNemovitosti/doc). Z `system` ho otevřete tak, že za základ adresy přidáte
`/softreal/publicExportNemovitosti/doc`. Přehled není úplný, kancelář může mít další jazyky nebo vlastní pole.
**Rozhoduje skutečné XML.** Neznámá pole přeskočte, prázdné nebo chybějící pole není chyba.

### Hlavní pole (přímo v řádku nabídky)

| Pole | Význam |
|---|---|
| `job_number` | číslo nabídky, stejné jako `id` ve volání |
| `job_number_prefix` | `N` nabídka v ČR, `F` zahraniční nabídka, `D` projekt v ČR, `DF` zahraniční projekt, `C` komerční objekt (budova) |
| `bus_type_id` | 1 prodej, 2 pronájem |
| `main_category_id` | 1 zemědělský objekt, 2 komerční objekt, 3 pozemek, 4 byt, 5 historický objekt, 6 dům, 7 hotel nebo restaurace, 8 nájemní dům, 9 komerční prostory, 10 chata nebo chalupa, 11 ostatní (třeba garáž). Projekt s víc druhy prostor má jen jednu kategorii podle prvního druhu z tohoto pořadí: byty (4), domy (6), komerční prostory (9), pozemky (3), garáže a stání (11). Všechny druhy jsou v `project_kind` v `xitems` (výběr víc hodnot, **jiná čísla**). |
| `user_id` | číslo makléře |
| `caption`, `public_description` | titulek a popis česky. Další jazyky mají na konci `_en`, `_de`, `_bg`, `_ru` nebo `_es`, ostatní jsou v `xitems` (třeba `title_pl` a `description_pl`). |
| `price` | cena. **0 = skrytá, 1 = „Info v RK“**, ani jednu neukazujte jako částku. |
| `price_currency_id` | 1 Kč, 2 EUR, 3 USD. Pole v `xitems`, jejichž název končí na `_currency`, mají **jiná čísla: 1 Kč, 2 USD, 3 EUR**. |
| `price_unit_id` | 1 za nemovitost, 2 za m², 3 za měsíc, 4 za m² a měsíc, 5 za rok, 6 za m² a rok |
| `price_note` | poznámka k ceně |
| `x_coord`, `y_coord` | **`x_coord` je zeměpisná šířka** (v ČR kolem 50), `y_coord` délka (kolem 14). Na konci může být písmeno (`50.08N`): u `N` a `E` ho jen odstraňte, u `S` a `W` číslo změňte na záporné. Šířka musí být od -90 do 90 a délka od -180 do 180, jinak mapu nezobrazujte. |
| `country_id` | země, jen u zahraničních nabídek. Čísla jsou v přehledu polí u `foreign_locality_country`. |
| `location`, `city_part`, `street` | obec, část obce a ulice, u nepřesné adresy je ulice prázdná. Obec v dalších jazycích může být v `location_en`, `location_de` a `location_bg`. |
| `region`, `region_id` | v ČR je `region` **název okresu** a `region_id` číslo kraje. V zahraničí může být `region` název regionu. |
| `is_exclusive` | 1 = výhradní nabídka |

V `public_description` je `&` i po načtení XML zapsané jako `&amp;`. Převeďte ho jednou zpátky. U `caption` to neplatí.

### Další pole (`xitems` a `checkboxes`)

- Řádek má název (`property_name`), český popisek (`property_label`) a hodnotu (`property_value`).
- **Výběr jedné hodnoty** má číslo a v dalším řádku `<pole>_name` název, který ukažte na webu. Když název nepřijde,
  pole vynechte. **Výběr víc hodnot** je JSON s texty, třeba `["1","3"]`, bez názvů. Ty jsou v přehledu polí.
- Zaškrtávací pole jsou v `checkboxes` a mají 0 nebo 1. Některá pole `eq_*` můžou být i v `xitems`.
- Předponu `sr_` neodstraňujte. Když je pole v `xitems` dvakrát, použijte poslední hodnotu.

| Pole v `xitems` | Význam |
|---|---|
| `sr_status` | 0 aktivní, 1 rezervace, 2 archiv, 3 prodáno nebo pronajato, 4 v přípravě, 5 dokončuje se, 6 pasivní. Ukažte všechny uložené nabídky i se stavem, o odstranění rozhoduje Softreal (`delete`). `sr_extra_info` má **jiná čísla** a nemusí být vyplněné, proto ho nepoužívejte. |
| `sr_usable_area`, `sr_floor_area`, `sr_building_area`, `sr_plot_area` | užitná, podlahová a zastavěná plocha a plocha pozemku v m² |
| `sr_floor_number`, `sr_floors` | podlaží a počet podlaží |
| `sr_flat_kind`, `sr_estate_kind`, `sr_office_kind`, `sr_commercial_kind`, `sr_hotel_kind` | dispozice bytu a druh pozemku, prostor, komerčního objektu nebo hotelu |
| `sr_object_type` | typ domu, 1 přízemní a 2 patrový, jen u domů (`main_category_id` 6) |
| `sr_building_type`, `sr_building_condition`, `sr_ownership` | druh stavby, stav objektu a vlastnictví. U vlastnictví použijte `sr_ownership_name`, číslo se může lišit od přehledu polí. |
| `energy_efficiency_rating` | energetická třída, 1 = A až 7 = G |
| `sr_balcony`, `sr_loggie`, `sr_terrace`, `sr_cellar`, `sr_garage`, `sr_parking_lots`, `sr_lift` | **1 = ano, -1 = ne.** Porovnávejte přímo s `1`, jinak se i `-1` může ukázat jako „ano“. |
| `sr_pool` | bazén, 1 = ano, 0 = ne |
| `parent_id` | číslo projektu nebo budovy, kam jednotka patří |
| `top`, `importance` | zvýrazněná nabídka (1 nebo prázdné) a důležitost, vyšší číslo patří výš |
| `linked_products` | čísla souvisejících nabídek oddělená čárkou |
| `price_from`, `price_to`, `total_area_from`, `total_area_to` | rozsah ceny a plochy, hlavně u projektů a budov. Cena má měnu a jednotku jako `price` a 0 ani 1 u ní taky neukazujte jako částku. |
| `youtube_id`, `matterport_url`, `kuula_url`, `nview_url` | video a virtuální prohlídky, `youtube_id` může být i celá adresa. Před vložením je zkontrolujte, viz Bezpečnost. |
| `pdf_url` | PDF nabídky, funguje jen u nabídky vystavené na webu |

Místo `sub_category_id` použijte třeba `house_subtype`, `sr_hotel_kind` nebo `sr_estate_kind`. `sub_category_id` má
vlastní čísla a nepřichází k němu název.

### Typ místnosti u fotky

`room_type` je jen u fotek, které ho mají vyplněný. Půdorysy mají 22 a 23, fotku s 27 (nesouvisející) nezobrazujte.
Ostatní typy jsou v přehledu polí.

## Testy

Export nejlíp vyzkoušíte přímo ze Softrealu:

1. Klikněte na **Otestovat spojení**. Test volá jen veřejné adresy na portu 80 nebo 443.
2. Vystavte nabídku na web a zkontrolujte ji, hlavně fotky, cenu a stav.
3. V Softrealu ji změňte a vystavte znovu. Na webu se musí přepsat, ne zdvojit.
4. V Softrealu ji z webu stáhněte. Z webu musí zmizet.
5. Vyzkoušejte to i s projektem a jeho jednotkou.

### Volání z příkazové řádky (nepovinné)

Hodí se hlavně na špatné heslo a opakovaná volání. Používejte jen testovací web a jeho heslo. Heslo i klíč zůstanou
v historii příkazů a po dobu volání jsou vidět i mezi běžícími procesy. Po testech proto v Softrealu **vygenerujte
nové heslo** (klíč se změní s ním).

`ID` je číslo nabídky, kterou má Softreal na tento web vystavenou. Pro `SYSTEM` a `CHANNEL` na testovacím webu dočasně
vypište parametry `system` a `channel_id` z volání po kliknutí na **Otestovat spojení**. Celou adresu nevypisujte, je
v ní heslo.

```bash
WEB='https://www.example.com/api/softreal'
SECRET='0123456789abcdef0123456789abcdef'
ID='1234'
SYSTEM='aHR0cHM6Ly9zMS5zeXN0ZW0uc29mdHJlYWwuY3ova2FuY2VsYXI='
CHANNEL='1001'

call() {
  curl -sS -w '\nHTTP %{http_code}\n' --get "$WEB" \
    --data-urlencode "system=$SYSTEM" --data-urlencode "channel_id=$CHANNEL" "$@"
}

# Seznam: HTTP 200 a {"list":[...]}, se špatným heslem HTTP 401
call --data-urlencode "secret=$SECRET" --data 'softrealAction=list'
call --data 'secret=spatne' --data 'softrealAction=list'

# Nabídka: HTTP 200 a {"ok":true,"url":"..."}. Spusťte ji dvakrát, nesmí se zdvojit.
call --data-urlencode "secret=$SECRET" --data 'softrealAction=add' --data "id=$ID"
```

`delete` takhle nezkoušejte. Smazal by nabídku jen na webu a v Softrealu by zůstala vystavená.

Dotaz nanečisto (jen 2. část) vrátí HTTP 200 a `{"ok":true,"test":true}`. Nic se neuloží:

```bash
RESPONSE_URL='https://s1.system.softreal.cz/kancelar/softreal/publicExportWordpress/response?channel_id=1001'
RESPONSE_KEY='klic-pro-dotazy'
ID='1234'

curl -sS -w '\nHTTP %{http_code}\n' -X POST "$RESPONSE_URL" \
  -H "Authorization: Bearer $RESPONSE_KEY" -H 'Content-Type: application/json' \
  -d "{\"request_id\":\"test-1\",\"product_id\":$ID,\"email\":\"jana@example.com\",\"test\":true}"
```

## Kontrolní seznam

Export nabídek:

- [ ] Špatné, prázdné i chybějící heslo vrátí 401, i když na webu není žádné nastavené.
- [ ] `add` s adresou mimo doménu `softreal.cz` vrátí 400 a web nic nestahuje.
- [ ] Opakované `add` nabídku přepíše, nezdvojí. Opakované `delete` vrátí `{"ok":true}`.
- [ ] `list` vrací jen nabídky ze Softrealu a při chybě HTTP 500.
- [ ] Po prázdném `<data>`, neplatném XML nebo chybě stahování zůstane uložená nabídka beze změny. Fotka s 404 se jen
  vynechá.
- [ ] Jednotka se uloží i bez projektu a později se k němu připojí.
- [ ] Nabídka s co nejvíc fotkami se uloží do 60 sekund.
- [ ] Cena 0 a 1 se neukáže jako částka, měna a stav jsou správně a `-1` se neukáže jako „ano“.
- [ ] Mapa nemá prohozenou šířku a délku.
- [ ] Na stránce jsou jen vybraná pole, HTML z popisu nespustí skript a videa a prohlídky jsou jen z povolených domén.
- [ ] Heslo není v prohlížeči, repozitáři ani logách a odpovědi nejdou do cache.

Dotazy z webu:

- [ ] Dotaz se uloží a e-mail odejde, i když Softreal neodpovídá.
- [ ] Opakování má stejné `request_id` a v Softrealu je jen jedna reakce.
- [ ] Po opravě klíče se dotazy odmítnuté s 401 pošlou znovu.
- [ ] Odpověď 200 bez platného JSON dotaz neoznačí jako odeslaný.
- [ ] Klíč není v prohlížeči, repozitáři ani logách.

## Časté chyby

| Co se děje | Nejčastější příčina |
|---|---|
| Test hlásí 401 nebo 403 | Na webu je jiné heslo, nebo volání blokuje firewall, ochrana proti botům či bezpečnostní plugin. |
| Test hlásí 404 | Adresa webu je špatně. Ve WordPressu může být vypnuté REST API. |
| Test říká, že web nevrátil seznam | Web místo JSON vrací HTML, třeba přihlášení, stránku údržby nebo odpověď z cache. |
| Web odmítá správné heslo | Je v něm `&`, `#`, `+` nebo `%`. Vygenerujte v Softrealu nové. |
| `<data>` je prázdné | Nabídka na tomto webu není vystavená, nebo v adrese chybí `wp=1` nebo `channel_id` z volání. |
| Stažení nabídky vrací 404 | V adrese chybí část za doménou (tady `/kancelar`). |
| Softreal hlásí, že web neodpovídá | Import trvá přes 60 sekund, nebo odpověď s HTTP 200 nemá `ok`. |
| Softreal hlásí chybu, i když se nabídka uložila | Odpověď není HTTP 200 a JSON objekt s `"ok":true`. Zkontrolujte kód i celé tělo, vadí třeba vypsané varování PHP. |
| Nabídka se po chybě neposlala znovu | Makléř ji musí vystavit znovu, automaticky se export neopakuje. |
| Nabídky z webu samy mizí | `list` vrací nabídky, které Softreal na tomto webu nemá vystavené. |
| Nabídka má starý obsah | Při stahování chybí `nocache=1`. |
| V popisu je vidět `&amp;` | Web ho nepřevedl zpátky na `&`. |
| Dotaz vrací 401 | Web používá exportní heslo nebo starý klíč, má jinou adresu, nebo server neposílá hlavičku `Authorization`. |
| Dotaz vrací 422 | V `request_id` jsou velká písmena, chybí e-mail i telefon, nebo je telefon poslaný jako číslo. |
