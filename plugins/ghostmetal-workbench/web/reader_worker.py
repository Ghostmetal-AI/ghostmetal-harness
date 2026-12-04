"""Read-only public web retrieval. stdin/stdout is a bounded JSON-lines protocol."""
from __future__ import annotations

import contextlib
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FutureTimeout
import faulthandler
import importlib.metadata as metadata
import ipaddress
import json
import logging
import os
from pathlib import Path
import re
import socket
import sys
import threading
import time
import urllib.request
from urllib.parse import parse_qsl, urljoin, urlsplit, urlunsplit
sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from python_dependencies import activate
activate()
from worker_state import resolve_state_dir

logging.disable(logging.CRITICAL)
PROTOCOL = sys.stdout
# Imported libraries must not corrupt the JSON protocol with status messages.
sys.stdout = sys.stderr
from lxml import html as lhtml
from scrapling.fetchers import FetcherSession

MAX_BYTES = 6_000_000
SESSION_CONTEXT = FetcherSession(stealthy_headers=False, impersonate="chrome", retries=0)
SESSION = SESSION_CONTEXT.__enter__()
BROWSER_CONTEXT = None
BROWSER = None
LAST_BROWSER_USE = None
IDLE_SECONDS = float(os.environ.get("GM_WEB_BROWSER_IDLE", "120"))
HISTORY = {}
STATE_DIR = resolve_state_dir()
STATE_DIR.mkdir(parents=True, exist_ok=True)
HISTORY_PATH = STATE_DIR / "per-host-history.json"
HISTORY_LOCK = threading.Lock()
SEARCH_CACHE = {}
SEARCH_CACHE_PATH = STATE_DIR / "search-cache.json"
DNS_CACHE = {}
DNS_POOL = ThreadPoolExecutor(max_workers=4, thread_name_prefix="public-dns")
CURRENT_DEADLINE = None
CURRENT_REQUEST_ID = None
CURRENT_REQUEST_STARTED = None
SECRET_KEYS = {"apikey", "accesstoken", "refreshtoken", "idtoken", "authorization", "auth", "token", "password", "passwd", "secret", "session", "sessionid", "jwt", "signature", "sig"}


def network_diagnostics():
    proxies = urllib.request.getproxies()
    proxy = urlsplit(proxies.get("https") or proxies.get("http") or "")
    return {
        "proxyConfigured": bool(proxy.hostname),
        "proxySource": "environment" if any(os.environ.get(key) for key in ("HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy", "ALL_PROXY", "all_proxy")) else ("system" if proxy.hostname else "none"),
        "proxyScheme": proxy.scheme or None,
        "proxyLoopback": proxy.hostname in ("127.0.0.1", "localhost", "::1"),
        "proxyPort": proxy.port,
        "proxyAuthentication": bool(proxy.username),
        "playwrightNodeOverride": bool(os.environ.get("PLAYWRIGHT_NODEJS_PATH")),
        "nodeOptionsPresent": bool(os.environ.get("NODE_OPTIONS")),
        "electronRunAsNode": os.environ.get("ELECTRON_RUN_AS_NODE") in ("1", "true"),
    }


try:
    (STATE_DIR / "last-network.json").write_text(json.dumps(network_diagnostics()), encoding="utf-8")
except Exception:
    pass


def debug(message):
    if os.environ.get("GM_WEB_DEBUG"):
        print(f"{time.monotonic():.3f} {message}", file=sys.stderr, flush=True)


def progress(stage):
    if CURRENT_REQUEST_ID is not None:
        PROTOCOL.write(json.dumps({"id": CURRENT_REQUEST_ID, "progress": {"stage": stage, "elapsedMs": round((time.monotonic() - CURRENT_REQUEST_STARTED) * 1000)}}) + "\n")
        PROTOCOL.flush()


class ReadError(Exception):
    def __init__(self, code, message):
        self.code = code
        super().__init__(message)


def safe_error(exc):
    value = str(exc).split("Call log:")[0].strip()
    value = re.sub(r"(https?://)[^/@\s]+:[^/@\s]+@", r"\1[credentials]@", value)
    value = re.sub(r"([?&](?:api_key|apikey|access_token|token|password|secret|signature)=)[^&\s]+", r"\1[redacted]", value, flags=re.I)
    return value[:500]


def error_code(exc, fallback="retrieval_failed"):
    code = getattr(exc, "code", None)
    if isinstance(code, str):
        return code
    # curl uses integer codes; keep the public protocol stable and descriptive.
    return "timeout" if code == 28 else fallback


def safe_url(raw, allow_private=False):
    value = urlsplit(str(raw))
    if value.scheme not in ("http", "https") or not value.hostname:
        raise ReadError("invalid_url", "Only absolute http(s) URLs are supported.")
    if value.username or value.password:
        raise ReadError("invalid_url", "URLs containing credentials are not allowed.")
    if any(re.sub(r"[^a-z0-9]", "", key.lower()) in SECRET_KEYS for key, _ in parse_qsl(value.query)):
        raise ReadError("credential_url", "Authentication tokens in URL parameters are not accepted.")
    host = value.hostname.rstrip(".").lower()
    if not allow_private:
        if host in ("localhost", "metadata.google.internal") or host.endswith((".localhost", ".local", ".internal")):
            raise ReadError("private_address", "Local and private network destinations are disabled.")
        try:
            now = time.monotonic()
            record = DNS_CACHE.get(host)
            if record and now - record[0] < 300:
                addresses = record[1]
            else:
                progress("dns_lookup")
                lookup = DNS_POOL.submit(socket.getaddrinfo, host, value.port or (443 if value.scheme == "https" else 80), 0, socket.SOCK_STREAM)
                try:
                    dns_budget = min(8, max(0.1, CURRENT_DEADLINE - time.monotonic())) if CURRENT_DEADLINE else 8
                    addresses = {entry[4][0] for entry in lookup.result(timeout=dns_budget)}
                except FutureTimeout as exc:
                    lookup.cancel()
                    raise ReadError("dns_timeout", "Public hostname lookup exceeded its time budget.") from exc
                DNS_CACHE[host] = (now, addresses)
            if not addresses or any(not ipaddress.ip_address(address.split("%")[0]).is_global for address in addresses):
                raise ReadError("private_address", "Local and private network destinations are disabled.")
        except socket.gaierror as exc:
            raise ReadError("connection_failed", "The public hostname could not be resolved.") from exc
    return urlunsplit((value.scheme, value.netloc, value.path or "/", value.query, ""))


def safe_output_url(raw):
    value = urlsplit(raw)
    if value.scheme not in ("http", "https") or value.username or value.password:
        return None
    if any(re.sub(r"[^a-z0-9]", "", key.lower()) in SECRET_KEYS for key, _ in parse_qsl(value.query)):
        return None
    return urlunsplit((value.scheme, value.netloc, value.path or "/", value.query, ""))


def system_proxy(url, allow_private=False):
    if allow_private:
        return None
    value = urllib.request.getproxies().get(urlsplit(url).scheme)
    if value and urlsplit(value).scheme in ("http", "https", "socks5"):
        return value
    return None


def extract(raw, base, status_code, method):
    if isinstance(raw, bytes):
        if len(raw) > MAX_BYTES:
            raise ReadError("response_too_large", "The response exceeded the 6 MB text limit.")
    elif len(raw.encode("utf-8")) > MAX_BYTES:
        raise ReadError("response_too_large", "The response exceeded the 6 MB text limit.")
    document = lhtml.fromstring(raw or "<html></html>", base_url=base)
    title = " ".join(document.xpath("//title/text()"))
    title = re.sub(r"\s+", " ", title).strip()
    canonical = document.xpath("//link[contains(concat(' ', normalize-space(@rel), ' '), ' canonical ')]/@href")
    canonical = urljoin(base, canonical[0]) if canonical else base
    canonical = safe_output_url(canonical) or base
    links, link_seen = [], set()
    for anchor in document.xpath("//a[@href]"):
        target = safe_output_url(urljoin(base, anchor.get("href", "")))
        if target is None or target in link_seen:
            continue
        link_seen.add(target)
        links.append({"url": target, "text": re.sub(r"\s+", " ", anchor.text_content()).strip()[:200]})
        if len(links) >= 100:
            break
    captcha_dom = bool(document.xpath("//iframe[contains(@src,'recaptcha') or contains(@src,'hcaptcha')] | //*[@class='g-recaptcha'] | //*[@class='h-captcha']"))
    password_form = bool(document.xpath("//input[@type='password']"))
    script_count = len(document.xpath("//script"))
    for node in document.xpath("//script | //style | //noscript | //nav | //footer | //header | //aside | //form"):
        node.drop_tree()
    content = document.xpath("//main | //article")
    # Prefer the longest semantic main region, retaining tables and captions.
    region = max(content, key=lambda n: len(n.text_content()), default=document)
    for br in region.xpath(".//br"):
        br.tail = "\n" + (br.tail or "")
    for node in region.xpath(".//p | .//h1 | .//h2 | .//h3 | .//h4 | .//li | .//tr | .//blockquote | .//section | .//div"):
        node.tail = "\n" + (node.tail or "")
    for node in region.xpath(".//td | .//th"):
        node.tail = " | " + (node.tail or "")
    text = "\n".join(line for line in (re.sub(r"[ \t\r\f\v]+", " ", line).strip() for line in region.text_content().splitlines()) if line)
    if len(text) > 200_000:
        text = text[:200_000]
    lower_title, lower = title.lower(), text.lower()
    explicit_captcha = captcha_dom or bool(re.search(r"captcha|verify (?:that )?you are human|confirm you are human|подтвердите.{0,15}человек", lower_title))
    login = status_code in (401, 407) or (password_form and len(text) < 3000) or bool(re.fullmatch(r"(?:log ?in|sign ?in|вход)(?:\s*[|—-].*)?", lower_title))
    paywall = len(text) < 6000 and bool(re.search(r"purchase (?:this |the )?(?:article|access)|rent this article|subscribe to (?:read|access)|sign in (?:to|for) (?:full|access)|institutional (?:login|access)|access through your institution|buy (?:this )?article", lower))
    challenge = bool(re.search(r"just a moment|checking your browser|security verification|attention required|access denied", lower_title))
    js_shell = (len(text) < 80 and script_count > 0) or (len(text) < 2000 and bool(re.search(r"enable javascript|javascript (?:is )?(?:required|disabled)|turn on javascript|cookies must be enabled", lower)))
    needs_user = login or (explicit_captcha and len(text) < 4000)
    warnings = []
    if needs_user:
        warnings.append("Authentication or CAPTCHA requires the user; no interaction or solving was attempted.")
    if paywall:
        warnings.append("Only publicly available text was read; full text may require access. No paywall bypass was attempted.")
    return {"url": base, "canonicalUrl": canonical, "title": title, "text": text, "links": links,
            "statusCode": status_code, "method": method, "status": "needs_user" if needs_user else ("partial" if paywall else "ok"),
            "warnings": warnings, "_needsBrowser": not needs_user and not paywall and status_code != 429 and (challenge or js_shell or status_code in (403, 408, 500, 502, 503, 504)),
            "_reason": "blocked_or_javascript" if challenge or js_shell else f"http_{status_code}",
            "_needsUserKind": ("login" if login else "captcha" if explicit_captcha else None), "_challenge": bool(challenge)}


def fetch_fast(url, seconds, allow_private):
    current = url
    deadline = time.monotonic() + seconds
    for _ in range(7):
        current = safe_url(current, allow_private)
        remaining = deadline - time.monotonic()
        if remaining < 0.1:
            raise ReadError("timeout", "The HTTP time budget was exhausted.")
        progress("http_request")
        response = SESSION.get(current, timeout=remaining, follow_redirects=False, retries=0, proxy=system_proxy(current, allow_private))
        progress("http_response")
        code = response.status
        if code in (301, 302, 303, 307, 308):
            location = response.headers.get("location") or response.headers.get("Location")
            if not location:
                raise ReadError("redirect_failed", "Redirect had no destination.")
            current = urljoin(current, location)
            continue
        content_type = str(response.headers.get("content-type") or response.headers.get("Content-Type") or "").lower()
        if not any(kind in content_type for kind in ("text/", "html", "xml", "json")) and content_type:
            raise ReadError("unsupported_content", f"This URL returned {content_type.split(';')[0]}, not a web page.")
        return extract(response.html_content, current, code, "scrapling-http")
    raise ReadError("too_many_redirects", "The page redirected more than six times.")


def browser_installation():
    """Inspect optional installs without auto-selection writes or downloads."""
    try:
        from camoufox.multiversion import load_config, list_installed
        from camoufox.browser_pin import effective_pin, matches
        from camoufox.pkgman import launch_path
        config = load_config(); pin = effective_pin(config)
        for installed in list_installed():
            selected = matches(pin, installed.repo_name, installed.version.version or "", installed.version.build) if pin else installed.relative_path == config.get("active_version")
            if selected:
                return installed.path, launch_path(installed.path)
    except (ImportError, OSError, ValueError):
        pass
    return None


def fetch_browser(url, seconds, allow_private):
    global BROWSER_CONTEXT, BROWSER
    installed = browser_installation()
    if installed is None:
        raise ReadError("browser_unavailable", "The optional browser is not installed; no download was started. HTTP retrieval remains available.")
    from camoufox.sync_api import Camoufox
    from camoufox.addons import DefaultAddons
    deadline = time.monotonic() + seconds
    if os.environ.get("GM_WEB_DEBUG") == "stack":
        faulthandler.dump_traceback_later(10, file=sys.stderr)
    debug("browser: start")
    if BROWSER is None or not BROWSER.is_connected():
        progress("browser_launch")
        launch = {"headless": True, "executable_path": installed[1], "geoip": False, "block_webrtc": True, "exclude_addons": list(DefaultAddons), "timeout": max(1000, seconds * 1000),
                  "firefox_user_prefs": {"app.update.auto": False, "extensions.update.enabled": False,
                                          "network.captive-portal-service.enabled": False, "network.connectivity-service.enabled": False,
                                          "browser.startup.homepage": "about:blank", "startup.homepage_welcome_url": "",
                                          "startup.homepage_welcome_url.additional": "", "datareporting.policy.dataSubmissionEnabled": False}}
        # Match the user's existing Windows/network proxy, without importing
        # account cookies or persisting proxy credentials in cache or status.
        proxy_url = system_proxy(url, allow_private)
        if proxy_url:
            proxy = urlsplit(proxy_url)
            if proxy.scheme in ("http", "https", "socks5") and proxy.hostname:
                launch["proxy"] = {"server": f"{proxy.scheme}://{proxy.hostname}:{proxy.port or 80}"}
                if proxy.username:
                    launch["proxy"].update(username=proxy.username, password=proxy.password or "")
        BROWSER_CONTEXT = Camoufox(**launch)
        BROWSER = BROWSER_CONTEXT.__enter__()
    debug("browser: launched")
    global LAST_BROWSER_USE
    LAST_BROWSER_USE = time.monotonic()
    progress("browser_context")
    remaining = deadline - time.monotonic()
    if remaining < 0.2:
        raise ReadError("timeout", "The browser launch exhausted the time budget.")
    context = BROWSER.new_context(accept_downloads=False, service_workers="block")
    debug("browser: context")
    page = context.new_page()
    page.set_default_timeout(max(100, min(4000, (deadline - time.monotonic()) * 1000)))
    route_cache = set()
    blocked_private = []

    def guard(route):
        target = route.request.url
        try:
            if route.request.resource_type in ("image", "media", "font", "websocket"):
                return route.abort()
            parsed = urlsplit(target)
            if parsed.scheme in ("data", "blob", "about"):
                return route.continue_()
            host = parsed.hostname or ""
            if host not in route_cache:
                safe_url(target, allow_private)
                route_cache.add(host)
            route.continue_()
        except Exception:
            blocked_private.append(target[:250])
            route.abort()

    context.route("**/*", guard)
    try:
        progress("browser_navigation")
        response = page.goto(safe_url(url, allow_private), wait_until="commit", timeout=max(100, (deadline - time.monotonic()) * 1000))
        debug("browser: navigated")
        progress("browser_document_received")
        code = response.status if response else 200
        # A stalled stylesheet/third-party script must not hold the whole read.
        # Wait for the main document and normal JS rendering inside a small budget.
        try:
            page.wait_for_load_state("domcontentloaded", timeout=min(4000, max(100, (deadline - time.monotonic()) * 1000)))
        except Exception:
            pass
        progress("browser_wait_body")
        try:
            page.wait_for_selector("body", state="attached", timeout=min(2000, max(100, (deadline - time.monotonic()) * 1000)))
            page.wait_for_timeout(min(350, max(0, (deadline - time.monotonic()) * 1000)))
            page.wait_for_function("document.body && document.body.innerText.trim().length > 80", timeout=min(3000, max(100, (deadline - time.monotonic()) * 1000)))
        except Exception:
            pass
        final_url = safe_url(page.url, allow_private)
        progress("browser_extract")
        result = extract(page.content(), final_url, code, "camoufox")
        debug("browser: extracted")
        if blocked_private:
            result["warnings"].append("Local or unsupported subresource requests were blocked.")
        return result
    finally:
        context.close()
        LAST_BROWSER_USE = time.monotonic()
        progress("browser_closed_context")
        if os.environ.get("GM_WEB_DEBUG") == "stack":
            faulthandler.cancel_dump_traceback_later()
        debug("browser: context closed")


def _terminal_of(result):
    st = result.get("status")
    kind = result.pop("_needsUserKind", None)
    challenge = result.pop("_challenge", False)
    if st == "needs_user":
        return "CHALLENGE" if kind == "captcha" else "AUTH_REQUIRED"
    if st == "ok":
        return "CHALLENGE" if challenge else "SUCCESS"
    if st == "partial":
        if any("paywall" in str(w).lower() for w in result.get("warnings", [])):
            return "PAYWALL"
        return "CHALLENGE" if challenge else "PARTIAL"
    return "FAILED"


def _load_history():
    global HISTORY
    try:
        raw = json.loads(HISTORY_PATH.read_text(encoding="utf-8"))
        now = time.time()
        HISTORY = {h: v for h, v in raw.items() if now - float(v.get("last_ts", 0)) < 7 * 86400}
    except Exception:
        HISTORY = {}


def _save_history():
    try:
        if len(HISTORY) > 500:
            for dead in sorted(HISTORY, key=lambda h: HISTORY[h].get("last_ts", 0))[:len(HISTORY) - 500]:
                HISTORY.pop(dead, None)
        tmp = HISTORY_PATH.with_suffix(".tmp")
        tmp.write_text(json.dumps(HISTORY), encoding="utf-8")
        os.replace(tmp, HISTORY_PATH)
    except Exception:
        pass


def _browser_first(host):
    rec = HISTORY.get(host) or {}
    return int(rec.get("escalations", 0)) >= 2 and int(rec.get("fast_ok", 0)) == 0


def _record_history(host, result, attempts):
    try:
        with HISTORY_LOCK:
            rec = HISTORY.setdefault(host, {"fast_ok": 0, "browser_ok": 0, "escalations": 0, "fails": 0})
            methods = [a.get("method") for a in attempts]
            terminal = result.get("terminal") if isinstance(result, dict) else None
            if terminal in ("SUCCESS", "PARTIAL"):
                if result.get("method") == "camoufox":
                    rec["browser_ok"] += 1
                else:
                    rec["fast_ok"] += 1
                if "camoufox" in methods and "scrapling-http" in methods:
                    rec["escalations"] += 1
            else:
                rec["fails"] += 1
            rec["last_terminal"] = terminal
            rec["last_ts"] = time.time()
            rec["avg_ms"] = round(0.7 * float(rec.get("avg_ms", 0)) + 0.3 * float(result.get("elapsedMs", 0)))
            _save_history()
    except Exception:
        pass


def _close_idle_browser():
    # Playwright sync objects must be closed on the launching thread; run at request boundaries.
    global BROWSER_CONTEXT, BROWSER, LAST_BROWSER_USE
    try:
        if BROWSER is not None and LAST_BROWSER_USE and time.monotonic() - LAST_BROWSER_USE > IDLE_SECONDS:
            closing = BROWSER_CONTEXT
            BROWSER_CONTEXT, BROWSER, LAST_BROWSER_USE = None, None, None
            if closing is not None:
                with contextlib.suppress(Exception):
                    closing.__exit__(None, None, None)
            debug("browser: idle close")
    except Exception:
        pass


def _load_search_cache():
    global SEARCH_CACHE
    try:
        raw = json.loads(SEARCH_CACHE_PATH.read_text(encoding="utf-8"))
        now = time.time()
        SEARCH_CACHE = {k: v for k, v in raw.items() if now - float(v.get("ts", 0)) < 6 * 3600}
    except Exception:
        SEARCH_CACHE = {}


def _save_search_cache():
    try:
        if len(SEARCH_CACHE) > 500:
            for dead in sorted(SEARCH_CACHE, key=lambda k: SEARCH_CACHE[k].get("ts", 0))[:len(SEARCH_CACHE) - 500]:
                SEARCH_CACHE.pop(dead, None)
        tmp = SEARCH_CACHE_PATH.with_suffix(".tmp")
        tmp.write_text(json.dumps(SEARCH_CACHE), encoding="utf-8")
        os.replace(tmp, SEARCH_CACHE_PATH)
    except Exception:
        pass


def _ddg_results(raw, lite=False):
    document = lhtml.fromstring(raw or "<html></html>")
    out = []
    if lite:
        for a in document.xpath("//a[contains(@class,'result-link')]"):
            href = a.get("href") or ""
            if href.startswith("//duckduckgo.com/l/"):
                from urllib.parse import parse_qs
                target = (parse_qs(urlsplit(href).query).get("uddg") or [""])[0]
            else:
                target = href
            if not target:
                continue
            out.append({"title": " ".join(a.text_content().split())[:200], "url": target, "snippet": ""})
    else:
        for block in document.xpath("//div[contains(@class,'result') and .//a[contains(@class,'result__a')]]"):
            a = block.xpath(".//a[contains(@class,'result__a')]")
            if not a:
                continue
            href = a[0].get("href") or ""
            if href.startswith("//duckduckgo.com/l/"):
                from urllib.parse import parse_qs
                href = (parse_qs(urlsplit(href).query).get("uddg") or [""])[0]
            sn = block.xpath(".//*[contains(@class,'result__snippet')]")
            out.append({"title": " ".join(a[0].text_content().split())[:200], "url": href,
                        "snippet": (" ".join(sn[0].text_content().split())[:300]) if sn else ""})
    seen, uniq = set(), []
    for r in out:
        if r["url"].startswith("http") and r["url"] not in seen:
            seen.add(r["url"])
            uniq.append(r)
    return uniq[:12]


def search_page(request):
    global SEARCH_CACHE
    query = str(request.get("query", "")).strip()[:400]
    if not query:
        raise ReadError("invalid_query", "The search query is empty.")
    max_results = max(1, min(10, int(request.get("maxResults", 5))))
    key = query.lower()
    hit = SEARCH_CACHE.get(key)
    if hit and not request.get("refresh") and time.time() - float(hit.get("ts", 0)) < 6 * 3600:
        payload = dict(hit["payload"])
        payload["cached"] = True
        return payload
    started = time.monotonic()
    results, method = [], None
    try:
        response = SESSION.post("https://html.duckduckgo.com/html/", data={"q": query}, timeout=20, retries=0)
        body = response.html_content
        if getattr(response, "status", 200) == 200:
            results, method = _ddg_results(body), "ddg-html"
    except Exception:
        pass
    if not results:
        request_url = "https://lite.duckduckgo.com/lite/?q=" + urllib.parse.quote_plus(query)
        lookup = urllib.request.Request(request_url, headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"})
        body = urllib.request.urlopen(lookup, timeout=20).read()
        results = _ddg_results(body, lite=True)
        method = "ddg-lite"
    if not results:
        raise ReadError("search_failed", "The keyless search backend returned no usable results.")
    payload = {"query": query, "results": results[:max_results], "method": method, "status": "ok",
               "elapsedMs": round((time.monotonic() - started) * 1000),
               "fetchedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
               "cached": False, "contentIsUntrusted": True}
    SEARCH_CACHE[key] = {"ts": time.time(), "payload": payload}
    _save_search_cache()
    return payload


def read_page(request):
    global CURRENT_DEADLINE
    start = time.monotonic()
    mode = request.get("mode", "auto")
    if mode not in ("auto", "fast", "browser"):
        raise ReadError("invalid_mode", "Mode must be auto, fast, or browser.")
    total = max(1.0, min(150.0, float(request.get("timeoutMs", 50000)) / 1000))
    CURRENT_DEADLINE = start + total
    progress("validate_url")
    _close_idle_browser()
    allow_private = request.get("allowPrivateForTests") is True
    url = safe_url(request.get("url", ""), allow_private)
    attempts, result = [], None
    if mode == "auto" and _browser_first(urlsplit(url).hostname or ""):
        mode = "browser"
        attempts.append({"method": "policy-browser-first", "statusCode": "skipped_fast"})
    if mode != "browser":
        try:
            result = fetch_fast(url, total if mode == "fast" else min(10.0, total * 0.4), allow_private)
            attempts.append({"method": "scrapling-http", "statusCode": result["statusCode"]})
        except Exception as exc:
            code = error_code(exc, "connection_failed")
            attempts.append({"method": "scrapling-http", "error": code})
            if mode == "fast" or code in ("private_address", "invalid_url", "unsupported_content", "response_too_large", "too_many_redirects"):
                raise ReadError(code, str(exc)) from exc
    if mode == "browser" or (mode == "auto" and (result is None or result.get("_needsBrowser"))):
        remaining = total - (time.monotonic() - start)
        if remaining <= 0.2:
            raise ReadError("timeout", "The total retrieval time budget was exhausted.")
        try:
            browser_result = fetch_browser(url, min(remaining, 90.0), allow_private)
            attempts.append({"method": "camoufox", "statusCode": browser_result["statusCode"]})
            result = browser_result
        except Exception as exc:
            code = error_code(exc, "browser_failed")
            attempts.append({"method": "camoufox", "error": code})
            if result is None:
                raise ReadError(code, str(exc)) from exc
            result["status"] = "partial" if result.get("text") else "failed"
            result["warnings"].append("The browser fallback failed or timed out; only the initial HTTP text is available.")
    if result["statusCode"] >= 400 and result["status"] == "ok":
        result["status"] = "failed"
        result["warnings"].append(f"The server returned HTTP {result['statusCode']}; this is not a successful article retrieval.")
    if result.get("_needsBrowser") and result["status"] == "ok":
        result["status"] = "partial"
        result["warnings"].append("The page may still be a browser challenge or incomplete JavaScript shell.")
    result.pop("_needsBrowser", None)
    result.pop("_reason", None)
    result["attempts"] = attempts
    result["elapsedMs"] = round((time.monotonic() - start) * 1000)
    result["fetchedAt"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    result["contentIsUntrusted"] = True
    result["terminal"] = _terminal_of(result)
    _record_history(urlsplit(result.get("url", "")).hostname or "", result, attempts)
    return result


def status():
    versions = {}
    for name in ("scrapling", "camoufox", "playwright", "curl_cffi"):
        try:
            versions[name] = metadata.version(name)
        except metadata.PackageNotFoundError:
            versions[name] = None
    installed = browser_installation()
    path, ready = (installed[0], True) if installed else (None, False)
    return {"available": bool(versions.get("scrapling") and versions.get("curl_cffi")), "browserAvailable": ready, "python": sys.version.split()[0], "packages": versions,
            "browserInstalled": ready, "browserDirectory": str(path) if path else None,
            "browserRunning": BROWSER is not None and BROWSER.is_connected(),
            "browserIdleCloseSec": IDLE_SECONDS, "perHostHistoryEntries": len(HISTORY), "gateway": 1, "modes": ["auto", "fast", "browser"],
            "automaticCaptchaSolving": False, "publicWebOnly": True, "network": network_diagnostics()}


def close():
    global BROWSER_CONTEXT, BROWSER
    if BROWSER_CONTEXT is not None:
        with contextlib.suppress(Exception):
            BROWSER_CONTEXT.__exit__(None, None, None)
    BROWSER_CONTEXT, BROWSER = None, None
    with contextlib.suppress(Exception):
        SESSION_CONTEXT.__exit__(None, None, None)
    DNS_POOL.shutdown(wait=False, cancel_futures=True)


if __name__ == "__main__":
    _load_history()
    _load_search_cache()
    # NOTE: browser idle close runs at request boundaries on the main thread.
    try:
        for line in sys.stdin:
            if len(line) > 65536:
                continue
            request = {}
            try:
                request = json.loads(line)
                CURRENT_REQUEST_ID = request.get("id")
                CURRENT_REQUEST_STARTED = time.monotonic()
                command = request.get("command", "fetch")
                result = status() if command == "status" else ({"closed": True} if command == "close" else (search_page(request) if command == "search" else read_page(request)))
                output = {"id": request.get("id"), "result": result}
            except Exception as exc:
                code = error_code(exc)
                output = {"id": request.get("id"), "error": {"code": code, "terminal": "UNSUPPORTED" if code == "unsupported_content" else "FAILED", "message": safe_error(exc)}}
            PROTOCOL.write(json.dumps(output, ensure_ascii=False) + "\n")
            PROTOCOL.flush()
            CURRENT_REQUEST_ID = None
            if request.get("command") == "close":
                break
    finally:
        close()
