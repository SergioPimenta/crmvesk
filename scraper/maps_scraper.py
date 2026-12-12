"""Scraper gratuito do Google Maps via Playwright (sem API paga)."""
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
MAX_TAB_VISITS = 8
USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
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

DETAIL_JS = r"""(panel) => {
  const root = panel
    ? [...document.querySelectorAll('div[role="main"]')].find((m) => m.getAttribute('aria-label') === panel)
    : document;
  let phone = '';
  const tel = root.querySelector('a[href^="tel:"]');
  if (tel) phone = (tel.getAttribute('href') || '').replace('tel:', '').trim();
  if (!phone) {
    const btn = root.querySelector('button[data-item-id^="phone"]');
    if (btn) phone = btn.getAttribute('data-item-id').split('tel:')[1] || btn.getAttribute('aria-label') || '';
  }
  const authority = root.querySelector('a[data-item-id="authority"]');
  const address = root.querySelector('button[data-item-id="address"]');
  const rating = root.querySelector('div.F7nice');
  const category = root.querySelector('button[jsaction*="category"]');
  return {
    name: (root.querySelector('h1.DUwDvf') || {}).innerText || '',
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
    if route.request.resource_type in ("image", "media", "font"):
        route.abort()
    else:
        route.continue_()


def _read_place(page) -> dict:
    page.wait_for_selector("h1.DUwDvf", timeout=12000)
    page.wait_for_timeout(600)
    return page.evaluate(DETAIL_JS)


def _read_panel(page, href: str, name: str, maps_id: str) -> dict:
    """Abre a ficha no painel lateral (sem sair da lista), bem mais rápido que carregar outra página."""
    link = page.locator(f'div[role="feed"] a[href^="{href}"]').first
    link.evaluate("el => el.click()")
    if maps_id:
        try:
            page.wait_for_function("(id) => location.href.includes(id)", arg=maps_id, timeout=1500)
        except Exception:
            # O clique se perde quando a página ainda está montando a lista.
            link.evaluate("el => el.click()")
    page.wait_for_function(
        """([name, id]) => (!id || location.href.includes(id)) && [...document.querySelectorAll('div[role="main"]')]
            .some((m) => m.getAttribute('aria-label') === name && m.querySelector('[data-item-id]'))""",
        arg=[name, maps_id],
        timeout=6000,
    )
    return page.evaluate(DETAIL_JS, name)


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
    detail = {"page": None, "tabs": 0}

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=headless, args=["--disable-dev-shm-usage", "--no-sandbox", "--disable-gpu"])
        context = browser.new_context(locale="pt-BR", viewport={"width": 1360, "height": 900}, user_agent=USER_AGENT)
        context.route("**/*", _block_heavy)
        page = context.new_page()
        page.set_default_timeout(35000)

        def complete_from_place(item: dict) -> None:
            """O card não trouxe telefone ou não informa o site: confere na ficha da empresa."""
            if (item["telefoneRaw"] and not item.get("siteUnverified")) or not item["mapsUrl"]:
                return
            if time.monotonic() > deadline - 8:
                return
            info = None
            try:
                info = _read_panel(page, item["mapsUrl"], item["nome"], item["mapsId"])
            except Exception:
                if detail["tabs"] < MAX_TAB_VISITS and time.monotonic() < deadline - 12:
                    detail["tabs"] += 1
                    try:
                        detail["page"] = detail["page"] or context.new_page()
                        detail["page"].goto(item["mapsUrl"], wait_until="domcontentloaded", timeout=20000)
                        info = _read_place(detail["page"])
                    except Exception:
                        info = None
            if not info:
                return
            if not item["telefoneRaw"] and len(digits_only(info.get("phone"))) >= 10:
                item["telefone"] = format_phone_br(info["phone"])
                item["telefoneRaw"] = clean_phone(info["phone"])
            if not item["site"] and info.get("site"):
                item["site"] = info["site"].strip()
                item["siteType"] = site_type(item["site"])
            item["siteUnverified"] = False
            item["endereco"] = item["endereco"] or (info.get("address") or "").strip()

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
            if is_known(item, exclude):
                stats["known"] += 1
                return
            # Filtros que o card já responde: não vale abrir a ficha de quem vai ser descartado.
            quick = {**filters, "website": "any", "onlyWithPhone": False, "onlyMobile": False}
            if item["telefoneRaw"]:
                quick.update(onlyWithPhone=filters.get("onlyWithPhone"), onlyMobile=filters.get("onlyMobile"))
            if not matches_filters(item, quick):
                stats["filtered"] += 1
                return
            complete_from_place(item)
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
                for card in cards:
                    if len(results) >= max_results or time.monotonic() >= deadline or stopped():
                        break
                    consider(parse_card(card))
                    report()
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
