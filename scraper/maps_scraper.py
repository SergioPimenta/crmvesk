"""Scraper gratuito do Google Maps via Playwright (sem API paga)."""
import json
import re
import time
import unicodedata
from urllib.parse import quote_plus, urlparse

PHONE_RE = re.compile(r"\(\d{2}\)\s*\d{4,5}[-\s]?\d{4}")
PHONE_ALT_RE = re.compile(r"\b\d{2}\s+\d{4,5}[-\s]?\d{4}\b")
RATING_RE = re.compile(r"(\d[,.]\d)")
REVIEWS_RE = re.compile(r"\d[,.]\d\s*\(([\d.]+)\)")
REVIEWS_LABEL_RE = re.compile(r"([\d.]+)\s*(?:avalia|coment)", re.IGNORECASE)
HOURS_RE = re.compile(r"^(aberto|fechado|fecha|abre|fechará|abrirá|24 horas|temporariamente|permanentemente)", re.IGNORECASE)
CLOSED_RE = re.compile(r"(permanentemente fechado|fechado permanentemente)", re.IGNORECASE)
ICONS_RE = re.compile("[\ue000-\uf8ff]")
PLACE_ID_RE = re.compile(r"^0x[0-9a-f]+:0x[0-9a-f]+$")
MAPS_ID_RE = re.compile(r"!1s(0x[0-9a-f]+:0x[0-9a-f]+)", re.IGNORECASE)

WHATSAPP_HOSTS = ("wa.me", "api.whatsapp.com", "wa.link", "whats.link", "chat.whatsapp.com")
SOCIAL_HOSTS = (
    "instagram.com",
    "facebook.com",
    "fb.com",
    "linktr.ee",
    "linktree.com",
    "tiktok.com",
    "youtube.com",
    "linkedin.com",
    "beacons.ai",
    "bio.link",
    "bit.ly",
)

MAX_RESULTS = 60
USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
)

# O serviço roda em 512 MB: nada de desenhar o mapa (WebGL por software é o que mais pesa).
LAUNCH_ARGS = (
    "--disable-dev-shm-usage",
    "--no-sandbox",
    "--disable-gpu",
    "--disable-webgl",
    "--disable-3d-apis",
    "--disable-software-rasterizer",
    "--disable-extensions",
    "--disable-background-networking",
    "--renderer-process-limit=1",
)

# Lê de uma vez todos os cards a partir do índice pedido (muito menos idas e voltas ao navegador).
CARDS_JS = r"""(articles, start) => articles.slice(start).map((el) => {
  const link = el.querySelector('a.hfpxzc');
  const stars = [...el.querySelectorAll('[role="img"][aria-label]')]
    .map((n) => n.getAttribute('aria-label') || '')
    .find((t) => /estrela|star/i.test(t)) || '';
  let site = '';
  for (const a of el.querySelectorAll('a[href^="http"]')) {
    if (a === link) continue;
    const href = a.href || '';
    const aria = (a.getAttribute('aria-label') || '').toLowerCase();
    const value = (a.getAttribute('data-value') || '').toLowerCase();
    if (/google\.[a-z.]+\/(maps|aclk|local)|gstatic\.com/.test(href)) continue;
    if (value === 'website' || aria.includes('site') || aria.includes('website')) { site = href; break; }
  }
  return {
    name: (link && link.getAttribute('aria-label')) || '',
    href: (link && link.href) || '',
    text: el.innerText || '',
    full: el.textContent || '',
    stars,
    site,
    // Em várias categorias a lista não traz botões: aí o site só aparece na ficha da empresa.
    actions: !!el.querySelector('[data-value="Website"], [data-value="Rotas"], [data-value="Directions"]'),
  };
})"""

DETAIL_JS = r"""() => {
  let phone = '';
  const tel = document.querySelector('a[href^="tel:"]');
  if (tel) phone = (tel.getAttribute('href') || '').replace('tel:', '').trim();
  if (!phone) {
    const btn = document.querySelector('button[data-item-id^="phone"]');
    if (btn) phone = btn.getAttribute('data-item-id').split('tel:')[1] || btn.getAttribute('aria-label') || '';
  }
  const authority = document.querySelector('a[data-item-id="authority"]');
  const address = document.querySelector('button[data-item-id="address"]');
  const rating = document.querySelector('div.F7nice');
  const category = document.querySelector('button[jsaction*="category"]');
  return {
    name: (document.querySelector('h1.DUwDvf') || {}).innerText || '',
    phone,
    site: authority ? authority.href : '',
    address: address ? (address.getAttribute('aria-label') || address.innerText || '').replace(/^Endere[cç]o:\s*/i, '') : '',
    rating: rating ? rating.innerText : '',
    category: category ? category.innerText : '',
  };
}"""


def digits_only(phone: str) -> str:
    return re.sub(r"\D", "", phone or "")


def normalize_text(value: str) -> str:
    text = unicodedata.normalize("NFD", (value or "").lower())
    text = "".join(c for c in text if unicodedata.category(c) != "Mn")
    return re.sub(r"\s+", " ", text).strip()


def clean_phone(phone: str) -> str:
    """Só dígitos, sem o 55 do país nem o zero de longa distância (0800/0300 ficam)."""
    d = digits_only(phone)
    if d.startswith("0") and not d.startswith(("0800", "0300")):
        d = d.lstrip("0")
    if len(d) in (12, 13) and d.startswith("55"):
        d = d[2:]
    return d


def phone_key(phone: str) -> str:
    """DDD + 8 últimos dígitos: ignora o 55 e o nono dígito (mesma regra do CRM)."""
    d = clean_phone(phone)
    if len(d) not in (10, 11):
        return ""
    return d[:2] + d[-8:]


def is_mobile(phone: str) -> bool:
    d = clean_phone(phone)
    return len(d) == 11 and d[2] == "9"


def format_phone_br(phone: str) -> str:
    if not phone:
        return "—"
    d = clean_phone(phone)
    if d.startswith(("0800", "0300")) and len(d) == 11:
        return f"{d[:4]} {d[4:7]} {d[7:]}"
    if len(d) == 11:
        return f"({d[:2]}) {d[2:7]}-{d[7:]}"
    if len(d) == 10:
        return f"({d[:2]}) {d[2:6]}-{d[6:]}"
    return phone.strip()


def _host(url: str) -> str:
    try:
        host = (urlparse(url).hostname or "").lower()
    except ValueError:
        return ""
    return host[4:] if host.startswith("www.") else host


def _is_host(host: str, hosts: tuple) -> bool:
    return any(host == h or host.endswith("." + h) for h in hosts)


def site_type(url: str) -> str:
    """'site' (próprio), 'whatsapp', 'social' ou '' (sem link)."""
    if not url:
        return ""
    host = _host(url)
    if _is_host(host, WHATSAPP_HOSTS):
        return "whatsapp"
    if _is_host(host, SOCIAL_HOSTS):
        return "social"
    return "site"


def site_key(url: str) -> str:
    """Identidade do link. Em redes sociais e WhatsApp o domínio é compartilhado: entra o caminho."""
    if not url:
        return ""
    host = _host(url)
    if not host:
        return ""
    if site_type(url) == "site" and host not in ("sites.google.com",):
        return host
    parsed = urlparse(url)
    path = parsed.path.rstrip("/").lower()
    if host == "api.whatsapp.com":
        match = re.search(r"phone=(\d+)", parsed.query or "")
        path = f"/{match.group(1)}" if match else path
    return host + path if path else ""


def parse_category_address(lines: list) -> tuple:
    """A linha do card no formato 'Categoria ·  · Endereço' (horário e nota também usam '·')."""
    for raw in lines:
        line = ICONS_RE.sub("", raw).strip()
        if "·" not in line or HOURS_RE.match(line) or PHONE_RE.search(line) or re.match(r"^\d[,.]\d", line):
            continue
        parts = [p.strip() for p in line.split("·")]
        parts = [p for p in parts if p and not re.match(r"^(r\$|\$)", p, re.IGNORECASE)]
        if not parts:
            continue
        return parts[0], parts[-1] if len(parts) > 1 else ""
    return "", ""


def _to_float(value: str):
    match = RATING_RE.search(value or "")
    return float(match.group(1).replace(",", ".")) if match else None


def _to_int(value: str):
    d = digits_only(value)
    return int(d) if d else None


def parse_places(body: str) -> dict:
    """Dados completos que o Google envia junto com a lista (`/search?tbm=map`): {mapsId: {site, phone}}.

    É um formato interno: cada empresa é uma lista com o identificador na posição 10, o nome na 11,
    o site em [7][0] e o telefone em [178][0][0]. Se mudar, o resultado é um dicionário vazio.
    """
    text = (body or "").strip()
    if text.startswith(")]}'"):
        text = text[4:]
    text = text.strip().removesuffix('/*""*/')
    try:
        data = json.loads(text)
        if isinstance(data, dict):
            data = json.loads(str(data.get("d") or "")[4:])
    except ValueError:
        return {}

    def first_text(node, *path) -> str:
        for index in path:
            if not isinstance(node, list) or len(node) <= index:
                return ""
            node = node[index]
        return node if isinstance(node, str) else ""

    places: dict = {}
    stack = [data]
    while stack:
        node = stack.pop()
        if isinstance(node, dict):
            stack.extend(node.values())
        if not isinstance(node, list):
            continue
        stack.extend(node)
        if len(node) > 11 and isinstance(node[10], str) and isinstance(node[11], str) and PLACE_ID_RE.match(node[10]):
            places[node[10]] = {"site": first_text(node, 7, 0), "phone": first_text(node, 178, 0, 0)}
    return places


def build_item(name, phone, site, address, category, rating, reviews, href) -> dict:
    match = MAPS_ID_RE.search(href or "")
    return {
        "nome": (name or "").strip(),
        "telefone": format_phone_br(phone),
        "telefoneRaw": clean_phone(phone),
        "site": (site or "").strip(),
        "siteType": site_type((site or "").strip()),
        "endereco": (address or "").strip(),
        "categoria": (category or "").strip(),
        "rating": rating,
        "avaliacoes": reviews,
        "mapsUrl": (href or "").split("?")[0],
        "mapsId": match.group(1) if match else "",
    }


def parse_card(card: dict) -> dict:
    text = card.get("text") or ""
    lines = [line.strip() for line in text.split("\n") if line.strip()]
    phones = PHONE_RE.findall(text) or PHONE_ALT_RE.findall(text)
    category, address = parse_category_address(lines)
    stars = card.get("stars") or ""
    reviews = REVIEWS_LABEL_RE.search(stars) or REVIEWS_RE.search(card.get("full") or "") or REVIEWS_RE.search(text)
    item = build_item(
        card.get("name"),
        phones[-1] if phones else "",
        card.get("site"),
        address,
        category,
        _to_float(stars),
        _to_int(reviews.group(1)) if reviews else None,
        card.get("href"),
    )
    item["fechado"] = bool(CLOSED_RE.search(text))
    # Sem botão de site nem de rotas no card, "sem site" ainda não é uma informação.
    item["siteUnverified"] = not item["site"] and not card.get("actions")
    return item


def matches_filters(item: dict, filters: dict) -> bool:
    phone = item.get("telefoneRaw") or ""
    if filters.get("onlyWithPhone") and len(phone) < 10:
        return False
    if filters.get("onlyMobile") and not is_mobile(phone):
        return False
    website = filters.get("website") or "any"
    has_site = item.get("siteType") == "site"
    if website == "without" and item.get("siteUnverified"):
        return False
    if website == "with" and not has_site:
        return False
    if website == "without" and has_site:
        return False
    min_rating = float(filters.get("minRating") or 0)
    if min_rating and (item.get("rating") or 0) < min_rating:
        return False
    min_reviews = int(filters.get("minReviews") or 0)
    if min_reviews and (item.get("avaliacoes") or 0) < min_reviews:
        return False
    return True


def is_known(item: dict, exclude: dict) -> bool:
    """Empresa que o CRM já tem (contato, conversa ou busca anterior)."""
    key = phone_key(item.get("telefoneRaw") or "")
    if key and key in exclude["phones"]:
        return True
    link = site_key(item.get("site") or "")
    if link and link in exclude["sites"]:
        return True
    if item.get("mapsId") and item["mapsId"] in exclude["places"]:
        return True
    if not key and not link:
        return normalize_text(item.get("nome")) in exclude["names"]
    return False


def _dismiss_cookies(page) -> None:
    for label in ("Aceitar tudo", "Accept all"):
        button = page.get_by_role("button", name=label)
        try:
            if button.count():
                button.first.click(timeout=2500)
                page.wait_for_timeout(500)
                return
        except Exception:
            pass


def _block_heavy(route) -> None:
    url = route.request.url
    if route.request.resource_type in ("image", "media", "font") or "/maps/vt" in url or "/log204" in url:
        route.abort()
    else:
        route.continue_()


def _read_place(page) -> dict:
    page.wait_for_selector("h1.DUwDvf", timeout=12000)
    page.wait_for_timeout(600)
    return page.evaluate(DETAIL_JS)


def scrape_google_maps(
    query: str,
    limit: int = 30,
    headless: bool = True,
    only_with_phone: bool = False,
    time_budget_seconds: int = 120,
    filters: dict | None = None,
    exclude: dict | None = None,
    on_progress=None,
    should_stop=None,
    stats: dict | None = None,
) -> list[dict]:
    """Devolve até `limit` empresas que passam nos filtros e que ainda não são conhecidas."""
    text_query = (query or "").strip()
    if not text_query:
        raise ValueError("Informe o termo de busca")

    from playwright.sync_api import TimeoutError as PlaywrightTimeout
    from playwright.sync_api import sync_playwright

    filters = dict(filters or {})
    if only_with_phone:
        filters["onlyWithPhone"] = True
    exclude = {k: set((exclude or {}).get(k) or []) for k in ("phones", "sites", "names", "places")}
    stats = stats if stats is not None else {}
    stats.update({"scanned": 0, "known": 0, "filtered": 0, "exhausted": False})

    max_results = max(1, min(int(limit or 30), MAX_RESULTS))
    deadline = time.monotonic() + max(30, int(time_budget_seconds or 120))
    stopped = should_stop or (lambda: False)
    results: list[dict] = []
    seen: set[str] = set()
    places: dict = {}
    responses: list = []

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=headless, args=list(LAUNCH_ARGS))
        context = browser.new_context(locale="pt-BR", viewport={"width": 1360, "height": 900}, user_agent=USER_AGENT)
        context.route("**/*", _block_heavy)
        page = context.new_page()
        page.set_default_timeout(35000)
        page.on("response", lambda r: responses.append(r) if "tbm=map" in r.url else None)

        def read_responses() -> None:
            while responses:
                try:
                    places.update(parse_places(responses.pop(0).text()))
                except Exception:
                    pass

        def complete(item: dict) -> None:
            """O card omite o site em várias categorias (e às vezes o telefone): usa os dados da lista."""
            data = places.get(item["mapsId"])
            if not data:
                return
            if not item["telefoneRaw"] and len(digits_only(data["phone"])) >= 10:
                item["telefone"] = format_phone_br(data["phone"])
                item["telefoneRaw"] = clean_phone(data["phone"])
            if not item["site"] and data["site"].startswith("http"):
                item["site"] = data["site"]
                item["siteType"] = site_type(data["site"])
            item["siteUnverified"] = False

        def consider(item: dict) -> None:
            closed = item.pop("fechado", False)
            key = item["mapsId"] or f"{item['nome']}|{item['endereco']}"
            if not item["nome"] or key in seen:
                return
            seen.add(key)
            stats["scanned"] += 1
            if closed:
                stats["filtered"] += 1
                return
            complete(item)
            if is_known(item, exclude):
                stats["known"] += 1
            elif not matches_filters(item, filters):
                stats["filtered"] += 1
            else:
                results.append(item)
                # Cadastro repetido no Maps (mesmo telefone ou site) não ocupa outra vaga.
                key, link = phone_key(item["telefoneRaw"]), site_key(item["site"])
                if key:
                    exclude["phones"].add(key)
                if link:
                    exclude["sites"].add(link)

        def report() -> None:
            if on_progress:
                on_progress(list(results), dict(stats))

        try:
            page.goto(f"https://www.google.com/maps/search/{quote_plus(text_query)}", wait_until="domcontentloaded", timeout=60000)
            _dismiss_cookies(page)
            try:
                page.wait_for_selector('div[role="feed"], h1.DUwDvf', timeout=35000)
            except PlaywrightTimeout as exc:
                body = page.inner_text("body")[:4000].lower()
                if "não conseguiu encontrar" in body or "nenhum resultado" in body:
                    stats["exhausted"] = True
                    return results
                raise RuntimeError("Não foi possível carregar os resultados do Google Maps. Tente outro termo.") from exc

            feed = page.locator('div[role="feed"]')
            if not feed.count():
                # A busca caiu direto na ficha de uma única empresa.
                info = _read_place(page)
                item = build_item(
                    info.get("name"), info.get("phone"), info.get("site"), info.get("address"),
                    info.get("category"), _to_float(info.get("rating")), None, page.url,
                )
                consider(item)
                stats["exhausted"] = True
                report()
                return results

            articles = page.locator('div[role="feed"] div[role="article"]')
            read = 0
            stalls = 0
            while len(results) < max_results and time.monotonic() < deadline and not stopped():
                cards = articles.evaluate_all(CARDS_JS, read)
                read += len(cards)
                read_responses()
                for card in cards:
                    if len(results) >= max_results or time.monotonic() >= deadline or stopped():
                        break
                    consider(parse_card(card))
                report()
                if len(results) >= max_results:
                    break
                if "final da lista" in feed.inner_text():
                    stats["exhausted"] = True
                    break

                feed.evaluate("el => { el.scrollTop = el.scrollHeight }")
                try:
                    page.wait_for_function(
                        """(n) => document.querySelectorAll('div[role="feed"] div[role="article"]').length > n
                            || (document.querySelector('div[role="feed"]')?.innerText || '').includes('final da lista')""",
                        arg=read,
                        timeout=4000,
                    )
                    stalls = 0
                except PlaywrightTimeout:
                    stalls += 1
                    if stalls >= 3:
                        stats["exhausted"] = True
                        break
        finally:
            try:
                context.unroute_all(behavior="ignoreErrors")
            except Exception:
                pass
            browser.close()

    return results
