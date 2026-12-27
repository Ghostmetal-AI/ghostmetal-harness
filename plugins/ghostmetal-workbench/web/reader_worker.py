"""Read-only public web retrieval. stdin/stdout is a bounded JSON-lines protocol."""
from __future__ import annotations

import base64
import contextlib
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FutureTimeout
import faulthandler
import importlib.metadata as metadata
import ipaddress
import json
import logging
import os
from pathlib import Path
import random
import re
import socket
import sys
import threading
import time
import urllib.parse
import urllib.request
from urllib.parse import parse_qs, parse_qsl, quote_plus, urljoin, urlsplit, urlunsplit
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
try:
    from curl_cffi import CurlOpt as _CURL_OPT
    from curl_cffi.curl import CURL_WRITEFUNC_ERROR as _CURL_WRITEFUNC_ERROR
except Exception:
    _CURL_OPT = None
    _CURL_WRITEFUNC_ERROR = None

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
SEARCH_NEG_CACHE = {}
SEARCH_SESSIONS = {}
SEARCH_LOCK = threading.Lock()
ENGINE_LAST_HIT = {}
ENGINE_COOLDOWN_UNTIL = {}
SEARCH_MIN_INTERVAL_SEC = max(0.0, float(os.environ.get("GM_WEB_SEARCH_MIN_INTERVAL_SEC", "3.2")))
SEARCH_JITTER_SEC = max(0.0, float(os.environ.get("GM_WEB_SEARCH_JITTER_SEC", "1.3")))
SEARCH_COOLDOWN_SEC = max(1.0, float(os.environ.get("GM_WEB_SEARCH_COOLDOWN_SEC", "90")))
SEARCH_NEG_TTL_SEC = max(0.0, min(60.0, float(os.environ.get("GM_WEB_SEARCH_NEG_TTL_SEC", "30"))))
DNS_POOL = ThreadPoolExecutor(max_workers=4, thread_name_prefix="public-dns")
CURRENT_DEADLINE = None
CURRENT_REQUEST_ID = None
CURRENT_REQUEST_STARTED = None
SECRET_KEYS = {"apikey", "accesstoken", "refreshtoken", "idtoken", "authorization", "auth", "token", "password", "passwd", "secret", "session", "sessionid", "jwt", "signature", "sig"}
SECRET_VALUE_RE = re.compile(r"(?:gm1_[A-Za-z0-9_-]{8,}|sk-[A-Za-z0-9_-]{12,}|hf_[A-Za-z0-9]{12,}|xox[baprs]-[A-Za-z0-9-]{10,}|gh[pousr]_[A-Za-z0-9_]{12,}|github_pat_[A-Za-z0-9_]{16,}|(?:AKIA|ASIA)[0-9A-Z]{16}|eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}|-----BEGIN\s+[A-Z0-9 ]*PRIVATE KEY)")


def _contains_secret_value(text):
    if not text:
        return False
    if SECRET_VALUE_RE.search(text):
        return True
    try:
        from urllib.parse import unquote
        decoded = unquote(text)
        return decoded != text and bool(SECRET_VALUE_RE.search(decoded))
    except Exception:
        return False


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
    def __init__(self, code, message, details=None):
        self.code = code
        self.details = details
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


_NUMERIC_IPV4_PART_RE = re.compile(r"^(?:0x[0-9a-f]+|0[0-7]*|[1-9][0-9]*)$", re.I)


def _is_obfuscated_numeric_ip(host):
    parts = host.split(".")
    return 1 <= len(parts) <= 4 and all(_NUMERIC_IPV4_PART_RE.match(part) for part in parts)


def _resolve_and_validate_url(raw, allow_private=False):
    value = urlsplit(str(raw))
    if value.scheme not in ("http", "https") or not value.hostname:
        raise ReadError("invalid_url", "Only absolute http(s) URLs are supported.")
    if value.username or value.password:
        raise ReadError("invalid_url", "URLs containing credentials are not allowed.")
    if any(re.sub(r"[^a-z0-9]", "", key.lower()) in SECRET_KEYS for key, _ in parse_qsl(value.query)):
        raise ReadError("credential_url", "Authentication tokens in URL parameters are not accepted.")
    if _contains_secret_value(f"{value.path}?{value.query}"):
        raise ReadError("credential_url", "Secret material in URL path or parameters is not accepted.")
    host = value.hostname.rstrip(".").lower()
    pinned_resolve = None
    if not allow_private:
        if host in ("localhost", "metadata.google.internal", "metadata.goog") or host.endswith((".localhost", ".local", ".internal")):
            raise ReadError("private_address", "Local and private network destinations are disabled.")
        try:
            literal_ip = ipaddress.ip_address(host.split("%")[0])
        except ValueError:
            literal_ip = None
        if literal_ip is not None:
            if not literal_ip.is_global:
                raise ReadError("private_address", "Local and private network destinations are disabled.")
        elif _is_obfuscated_numeric_ip(host):
            raise ReadError("private_address", "Local and private network destinations are disabled.")
        elif not system_proxy(urlunsplit((value.scheme, value.netloc, "/", "", "")), allow_private):
            # Only perform local DNS resolution when connecting directly; when a proxy is active,
            # let the proxy resolve public hostnames to avoid local DNS leaks.
            try:
                port = value.port or (443 if value.scheme == "https" else 80)
                progress("dns_lookup")
                lookup = DNS_POOL.submit(socket.getaddrinfo, host, port, 0, socket.SOCK_STREAM)
                try:
                    dns_budget = min(8, max(0.1, CURRENT_DEADLINE - time.monotonic())) if CURRENT_DEADLINE else 8
                    raw_entries = lookup.result(timeout=dns_budget)
                    addresses = []
                    seen_addr = set()
                    for entry in raw_entries:
                        addr = entry[4][0].split("%")[0]
                        if addr not in seen_addr:
                            seen_addr.add(addr)
                            addresses.append(addr)
                except FutureTimeout as exc:
                    lookup.cancel()
                    raise ReadError("dns_timeout", "Public hostname lookup exceeded its time budget.") from exc
                if not addresses or any(not ipaddress.ip_address(address).is_global for address in addresses):
                    raise ReadError("private_address", "Local and private network destinations are disabled.")
                formatted = ",".join(f"[{addr}]" if ":" in addr else addr for addr in addresses[:8])
                pinned_resolve = [f"{host}:{port}:{formatted}"]
            except socket.gaierror as exc:
                raise ReadError("connection_failed", "The public hostname could not be resolved.") from exc
    return urlunsplit((value.scheme, value.netloc, value.path or "/", value.query, "")), pinned_resolve


def safe_url(raw, allow_private=False):
    return _resolve_and_validate_url(raw, allow_private)[0]


def safe_output_url(raw):
    value = urlsplit(raw)
    if value.scheme not in ("http", "https") or value.username or value.password:
        return None
    if any(re.sub(r"[^a-z0-9]", "", key.lower()) in SECRET_KEYS for key, _ in parse_qsl(value.query)):
        return None
    return urlunsplit((value.scheme, value.netloc, value.path or "/", value.query, ""))


def _user_proxy_settings():
    settings_path = os.environ.get("GM_PROXY_SETTINGS_PATH", "").strip()
    if not settings_path:
        return None
    try:
        p = Path(settings_path)
        if not p.is_file():
            return None
        data = json.loads(p.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else None
    except Exception:
        return None


def _matches_bypass(host, bypass_raw):
    if not host or not bypass_raw:
        return False
    h = host.lower()
    for pat in re.split(r"[;,\s]+", str(bypass_raw)):
        pat = pat.strip().lower()
        if not pat:
            continue
        if pat == "<local>" and "." not in h:
            return True
        if pat.startswith(".") and (h == pat[1:] or h.endswith(pat)):
            return True
        regex = "^" + re.escape(pat).replace(r"\*", ".*") + "$"
        if re.match(regex, h):
            return True
    return False


def system_proxy(url, allow_private=False):
    if allow_private:
        return None
    parsed = urlsplit(url)
    host = parsed.hostname or ""
    user = _user_proxy_settings()
    if user:
        mode = str(user.get("mode") or "system").strip().lower()
        if mode == "direct":
            return None
        if mode == "custom":
            if _matches_bypass(host, user.get("bypass", "")) or (host and urllib.request.proxy_bypass(host)):
                return None
            proto = str(user.get("protocol") or "http").strip().lower()
            phost = str(user.get("host") or "").strip()
            pport = str(user.get("port") or "").strip()
            if proto in ("http", "https", "socks5", "socks5h") and phost and pport:
                puser = str(user.get("username") or "").strip()
                ppass = str(user.get("password") or "")
                auth = ""
                if puser:
                    auth = quote_plus(puser) + (":" + quote_plus(ppass) if ppass else "") + "@"
                host_part = f"[{phost}]" if ":" in phost and not phost.startswith("[") else phost
                return f"{proto}://{auth}{host_part}:{pport}"
            return None
    if host and urllib.request.proxy_bypass(host):
        return None
    proxies = urllib.request.getproxies()
    value = proxies.get(parsed.scheme) or proxies.get("all")
    if value and urlsplit(value).scheme in ("http", "https", "socks5", "socks5h", "socks4", "socks4a"):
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


_BINARY_MAGIC_PREFIXES = (
    b"%PDF-",
    b"\x89PNG\r\n\x1a\n",
    b"\xff\xd8\xff",
    b"GIF87a",
    b"GIF89a",
    b"PK\x03\x04",
    b"PK\x05\x06",
    b"\x1f\x8b\x08",
    b"\x7fELF",
    b"\x00asm",
    b"RIFF",
    b"\xfe\xed\xfa\xce",
    b"\xfe\xed\xfa\xcf",
    b"\xce\xfa\xed\xfe",
    b"\xcf\xfa\xed\xfe",
    b"\xca\xfe\xba\xbe",
)


def _header_get(headers, name):
    if not headers:
        return ""
    val = headers.get(name) or headers.get(name.lower()) or headers.get(name.title())
    if val is not None:
        return str(val)
    target = name.lower()
    for k, v in headers.items():
        if str(k).lower() == target:
            return str(v)
    return ""


def _is_binary_payload(raw):
    if not raw:
        return False
    sample = raw[:4096] if isinstance(raw, bytes) else raw[:4096].encode("utf-8", "ignore")
    if sample.startswith(_BINARY_MAGIC_PREFIXES):
        return True
    if sample.startswith(b"MZ") and b"\x00" in sample[:64]:
        return True
    return b"\x00" in sample


def _decode_with_content_type(raw, content_type):
    if not isinstance(raw, bytes):
        return raw
    m = re.search(r"charset\s*=\s*[\"']?([a-z0-9._-]+)", content_type or "", re.I)
    if m:
        try:
            return raw.decode(m.group(1), errors="replace")
        except LookupError:
            pass
    return raw


def _bounded_session_request(session, method, url, *, data=None, timeout_sec=10.0, proxy=None, pinned_resolve=None):
    captured = []
    received = 0
    overflowed = False
    callback_called = False
    kwargs = {"timeout": timeout_sec, "follow_redirects": False, "retries": 0, "proxy": proxy}
    if _CURL_WRITEFUNC_ERROR is not None:
        def _on_chunk(chunk):
            nonlocal received, overflowed, callback_called
            callback_called = True
            received += len(chunk)
            if received > MAX_BYTES:
                overflowed = True
                return _CURL_WRITEFUNC_ERROR
            captured.append(chunk)
            return len(chunk)
        kwargs["content_callback"] = _on_chunk
    curl_session = getattr(session, "_curl_session", None)
    prev_curl_options = None
    curl_options_applied = False
    if _CURL_OPT is not None and curl_session is not None and hasattr(curl_session, "curl_options"):
        prev_curl_options = curl_session.curl_options
        next_opts = dict(prev_curl_options or {})
        next_opts[_CURL_OPT.MAXFILESIZE_LARGE] = MAX_BYTES
        if pinned_resolve and not proxy:
            next_opts[_CURL_OPT.RESOLVE] = pinned_resolve
        curl_session.curl_options = next_opts
        curl_options_applied = True
    try:
        if method == "POST":
            response = session.post(url, data=data, **kwargs)
        else:
            response = session.get(url, **kwargs)
    except Exception as exc:
        if overflowed or getattr(exc, "code", None) == 63:
            raise ReadError("response_too_large", "The response exceeded the 6 MB text limit.") from exc
        raise
    finally:
        if curl_options_applied:
            curl_session.curl_options = prev_curl_options
    headers = getattr(response, "headers", None) or {}
    content_length_raw = _header_get(headers, "content-length").strip()
    if content_length_raw.isdigit() and int(content_length_raw) > MAX_BYTES:
        raise ReadError("response_too_large", "The response exceeded the 6 MB text limit.")
    raw_body = b"".join(captured) if callback_called else (getattr(response, "html_content", "") or "")
    body_size = len(raw_body) if isinstance(raw_body, bytes) else len(raw_body.encode("utf-8", "ignore"))
    if body_size > MAX_BYTES:
        raise ReadError("response_too_large", "The response exceeded the 6 MB text limit.")
    return int(getattr(response, "status", 200)), headers, raw_body


def fetch_fast(url, seconds, allow_private):
    current = url
    deadline = time.monotonic() + seconds
    for _ in range(7):
        current, pinned_resolve = _resolve_and_validate_url(current, allow_private)
        remaining = deadline - time.monotonic()
        if remaining < 0.1:
            raise ReadError("timeout", "The HTTP time budget was exhausted.")
        progress("http_request")
        proxy = system_proxy(current, allow_private)
        code, headers, raw_body = _bounded_session_request(
            SESSION, "GET", current, timeout_sec=remaining, proxy=proxy, pinned_resolve=pinned_resolve
        )
        progress("http_response")
        if code in (301, 302, 303, 307, 308):
            location = _header_get(headers, "location")
            if not location:
                raise ReadError("redirect_failed", "Redirect had no destination.")
            current = urljoin(current, location)
            continue
        content_type = _header_get(headers, "content-type").lower()
        if content_type:
            if not any(kind in content_type for kind in ("text/", "html", "xml", "json")):
                raise ReadError("unsupported_content", f"This URL returned {content_type.split(';')[0]}, not a web page.")
        elif raw_body:
            raise ReadError("unsupported_content", "This URL did not declare a supported text or HTML Content-Type.")
        if _is_binary_payload(raw_body):
            raise ReadError("unsupported_content", "This URL returned binary content, not a web page.")
        return extract(_decode_with_content_type(raw_body, content_type), current, code, "scrapling-http")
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
            if proxy.scheme in ("http", "https", "socks5", "socks5h") and proxy.hostname:
                default_port = 443 if proxy.scheme == "https" else (1080 if proxy.scheme.startswith("socks") else 80)
                scheme = "socks5" if proxy.scheme == "socks5h" else proxy.scheme
                launch["proxy"] = {"server": f"{scheme}://{proxy.hostname}:{proxy.port or default_port}"}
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
    blocked_private = []

    def guard(route):
        target = route.request.url
        try:
            if route.request.resource_type in ("image", "media", "font", "websocket"):
                return route.abort()
            parsed = urlsplit(target)
            if parsed.scheme in ("data", "blob", "about"):
                return route.continue_()
            safe_url(target, allow_private)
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


ANOMALY_PATTERNS = re.compile(
    r"anomaly-modal|bots use duckduckgo|unfortunately,\s*bots|challenge-form|"
    r"please complete the following challenge|cc=botnet|g-recaptcha|h-captcha|"
    r"cf-turnstile|verify (?:that )?you are human|are you a robot|"
    r"unusual traffic|automated queries|captcha",
    re.I,
)
EMPTY_RESULT_PATTERNS = re.compile(
    r"no results\.|no more results\.|there are no results for|"
    r"did not match any|didn't match any|no results found for|"
    r"class=[\"'][^\"']*no-results",
    re.I,
)


def _decode_ddg_href(href):
    raw = str(href or "").strip()
    if not raw:
        return None
    if raw.startswith("//"):
        raw = "https:" + raw
    elif raw.startswith("/l/"):
        raw = "https://duckduckgo.com" + raw
    parsed = urlsplit(raw)
    if parsed.path.startswith("/l/") or "duckduckgo.com" in (parsed.hostname or ""):
        uddg = (parse_qs(parsed.query).get("uddg") or [""])[0]
        if uddg:
            return safe_output_url(uddg)
        if parsed.path.startswith("/l/"):
            return None
    return safe_output_url(raw)


def _decode_bing_href(href):
    raw = str(href or "").strip()
    if not raw:
        return None
    parsed = urlsplit(raw)
    if "/ck/a" in parsed.path:
        u = (parse_qs(parsed.query).get("u") or [""])[0]
        if u.startswith("a1"):
            payload = u[2:]
            payload += "=" * ((4 - len(payload) % 4) % 4)
            try:
                decoded = base64.urlsafe_b64decode(payload.encode("ascii")).decode("utf-8", "replace")
                clean = safe_output_url(decoded)
                if clean:
                    return clean
            except Exception:
                pass
    return safe_output_url(raw)


def _dedupe_results(out):
    seen, uniq = set(), []
    for item in out:
        url = item.get("url")
        if not url or not url.startswith("http") or url in seen:
            continue
        seen.add(url)
        uniq.append(item)
    return uniq[:12]


def _ddg_results(raw, lite=False):
    if isinstance(raw, bytes):
        raw = raw.decode("utf-8", "replace")
    document = lhtml.fromstring(raw or "<html></html>")
    out = []
    if lite:
        links = document.xpath("//a[contains(@class,'result-link')]")
        fallback_snippets = document.xpath("//td[contains(@class,'result-snippet')]")
        for idx, a in enumerate(links):
            target = _decode_ddg_href(a.get("href"))
            if not target:
                continue
            snippet = ""
            rows = a.xpath("ancestor::tr[1]")
            if rows:
                sibling = rows[0].getnext()
                for _ in range(2):
                    if sibling is None:
                        break
                    sn = sibling.xpath(".//td[contains(@class,'result-snippet')]")
                    if sn:
                        snippet = " ".join(sn[0].text_content().split())[:300]
                        break
                    sibling = sibling.getnext()
            if not snippet and len(fallback_snippets) == len(links):
                snippet = " ".join(fallback_snippets[idx].text_content().split())[:300]
            out.append({"title": " ".join(a.text_content().split())[:200], "url": target, "snippet": snippet})
    else:
        blocks = document.xpath("//div[contains(@class,'result') and .//a[contains(@class,'result__a')]]")
        if blocks:
            for block in blocks:
                a = block.xpath(".//a[contains(@class,'result__a')]")
                if not a:
                    continue
                target = _decode_ddg_href(a[0].get("href"))
                if not target:
                    continue
                sn = block.xpath(".//*[contains(@class,'result__snippet')]")
                out.append({
                    "title": " ".join(a[0].text_content().split())[:200],
                    "url": target,
                    "snippet": (" ".join(sn[0].text_content().split())[:300]) if sn else "",
                })
        else:
            for a in document.xpath("//a[contains(@class,'result__a')]"):
                target = _decode_ddg_href(a.get("href"))
                if not target:
                    continue
                out.append({"title": " ".join(a.text_content().split())[:200], "url": target, "snippet": ""})
    return _dedupe_results(out)


def _bing_results(raw):
    if isinstance(raw, bytes):
        raw = raw.decode("utf-8", "replace")
    document = lhtml.fromstring(raw or "<html></html>")
    out = []
    for li in document.xpath("//li[contains(@class,'b_algo')]"):
        anchors = li.xpath(".//h2//a[@href]")
        if not anchors:
            continue
        target = _decode_bing_href(anchors[0].get("href"))
        if not target:
            continue
        sn = li.xpath(".//div[contains(@class,'b_caption')]//p | .//p[contains(@class,'b_lineclamp')]")
        out.append({
            "title": " ".join(anchors[0].text_content().split())[:200],
            "url": target,
            "snippet": (" ".join(sn[0].text_content().split())[:300]) if sn else "",
        })
    return _dedupe_results(out)


def _searxng_results(raw):
    if isinstance(raw, bytes):
        raw = raw.decode("utf-8", "replace")
    data = json.loads(raw or "{}")
    out = []
    for row in data.get("results") or []:
        if not isinstance(row, dict):
            continue
        target = safe_output_url(str(row.get("url") or ""))
        if not target:
            continue
        out.append({
            "title": " ".join(str(row.get("title") or "").split())[:200],
            "url": target,
            "snippet": " ".join(str(row.get("content") or row.get("snippet") or "").split())[:300],
        })
    return _dedupe_results(out)


def _get_search_session(engine):
    entry = SEARCH_SESSIONS.get(engine)
    if entry is not None:
        return entry[1]
    ctx = FetcherSession(stealthy_headers=False, impersonate="chrome", retries=0)
    session = ctx.__enter__()
    SEARCH_SESSIONS[engine] = (ctx, session)
    return session


def _reset_search_session(engine):
    entry = SEARCH_SESSIONS.pop(engine, None)
    if entry is not None:
        with contextlib.suppress(Exception):
            entry[0].__exit__(None, None, None)
        return True
    return False


def _classify_search_response(engine, status_code, body_text, results):
    if results:
        return "ok", None
    if status_code in (403, 429, 503):
        return "rate_limited", f"HTTP {status_code}"
    if status_code == 202:
        return "blocked_200_anomaly", "HTTP 202 challenge or anomaly page"
    if status_code >= 400:
        return "transport", f"HTTP {status_code}"
    lower = (body_text or "").lower()
    if ANOMALY_PATTERNS.search(lower):
        return "blocked_200_anomaly", f"HTTP {status_code} anomaly or bot-challenge page"
    if EMPTY_RESULT_PATTERNS.search(lower):
        return "empty", "no matching results reported by search engine"
    if len(body_text or "") < 120:
        return "blocked_200_anomaly", f"HTTP {status_code} unexpectedly empty response ({len(body_text or '')} bytes)"
    return "parse_layout_changed", f"HTTP {status_code} returned HTML ({len(body_text or '')} bytes) with 0 parsed results"


def _pace_search_engine(engine, deadline):
    last = ENGINE_LAST_HIT.get(engine)
    if last is None or SEARCH_MIN_INTERVAL_SEC <= 0:
        return True, 0.0
    target_gap = SEARCH_MIN_INTERVAL_SEC + (random.uniform(0.0, SEARCH_JITTER_SEC) if SEARCH_JITTER_SEC > 0 else 0.0)
    wait = (last + target_gap) - time.monotonic()
    if wait <= 0:
        return True, 0.0
    remaining = deadline - time.monotonic()
    if remaining <= wait + 1.2:
        return False, wait
    progress(f"search_pace:{engine}")
    time.sleep(wait)
    return True, wait


def _search_cooldown_snapshot(now):
    return {
        eng: round(until - now, 1)
        for eng, until in ENGINE_COOLDOWN_UNTIL.items()
        if until > now
    }


def _safe_search_request(session, method, url, *, data=None, timeout_sec=10.0, allow_private=False):
    current = url
    cur_method = method
    cur_data = data
    deadline = time.monotonic() + timeout_sec
    for _ in range(5):
        current, pinned_resolve = _resolve_and_validate_url(current, allow_private)
        remaining = deadline - time.monotonic()
        if remaining < 0.2:
            raise ReadError("timeout", "Search request exceeded its time budget.")
        proxy = system_proxy(current, allow_private)
        status_code, headers, raw_body = _bounded_session_request(
            session, cur_method, current, data=cur_data, timeout_sec=remaining, proxy=proxy, pinned_resolve=pinned_resolve
        )
        if status_code in (301, 302, 303, 307, 308):
            location = _header_get(headers, "location")
            if not location:
                raise ReadError("redirect_failed", "Search redirect had no destination.")
            current = urljoin(current, location)
            if status_code in (301, 302, 303):
                cur_method = "GET"
                cur_data = None
            continue
        body = raw_body.decode("utf-8", "replace") if isinstance(raw_body, bytes) else (raw_body or "")
        return status_code, body
    raise ReadError("too_many_redirects", "Search endpoint redirected too many times.")


def _execute_search_engine(engine, query, timeout_sec, allow_private, test_endpoints):
    session = _get_search_session(engine)
    if engine == "ddg-html":
        url = (test_endpoints.get("ddg-html") if test_endpoints else None) or "https://html.duckduckgo.com/html/"
        status_code, body = _safe_search_request(session, "POST", url, data={"q": query}, timeout_sec=timeout_sec, allow_private=allow_private)
        return status_code, body, _ddg_results(body, lite=False) if status_code == 200 else []
    if engine == "ddg-lite":
        base = (test_endpoints.get("ddg-lite") if test_endpoints else None) or "https://lite.duckduckgo.com/lite/"
        sep = "&" if "?" in base else "?"
        status_code, body = _safe_search_request(session, "GET", f"{base}{sep}q={quote_plus(query)}", timeout_sec=timeout_sec, allow_private=allow_private)
        return status_code, body, _ddg_results(body, lite=True) if status_code == 200 else []
    if engine == "bing-html":
        base = (test_endpoints.get("bing-html") if test_endpoints else None) or "https://www.bing.com/search"
        sep = "&" if "?" in base else "?"
        status_code, body = _safe_search_request(session, "GET", f"{base}{sep}q={quote_plus(query)}&setlang=en", timeout_sec=timeout_sec, allow_private=allow_private)
        return status_code, body, _bing_results(body) if status_code == 200 else []
    if engine == "searxng":
        base = (test_endpoints.get("searxng") if test_endpoints else None) or os.environ.get("GM_WEB_SEARXNG_URL", "").strip()
        if not base:
            raise ReadError("engine_unconfigured", "SearXNG URL is not configured.")
        sep = "&" if "?" in base else "?"
        status_code, body = _safe_search_request(session, "GET", f"{base}{sep}q={quote_plus(query)}&format=json", timeout_sec=timeout_sec, allow_private=allow_private)
        return status_code, body, _searxng_results(body) if status_code == 200 else []
    raise ReadError("unknown_engine", f"Unknown search engine: {engine}")


def search_page(request):
    global SEARCH_CACHE, CURRENT_DEADLINE
    query = str(request.get("query", "")).strip()[:400]
    if not query:
        raise ReadError("invalid_query", "The search query is empty.")
    if _contains_secret_value(query):
        raise ReadError("credential_url", "Search queries containing secret material are not accepted.")
    max_results = max(1, min(10, int(request.get("maxResults", 5))))
    total = max(1.0, min(60.0, float(request.get("timeoutMs", 35000)) / 1000.0))
    refresh = request.get("refresh") is True
    allow_private = request.get("allowPrivateForTests") is True
    test_endpoints = request.get("_testEndpoints") if (allow_private and isinstance(request.get("_testEndpoints"), dict)) else None
    key = query.lower()

    hit = SEARCH_CACHE.get(key)
    if hit and not refresh and time.time() - float(hit.get("ts", 0)) < 6 * 3600:
        cached_payload = dict(hit["payload"])
        cached_payload["results"] = list(cached_payload.get("results") or [])[:max_results]
        cached_payload["cached"] = True
        return cached_payload

    with SEARCH_LOCK:
        started = time.monotonic()
        deadline = started + total
        CURRENT_DEADLINE = deadline

        # Short in-memory negative cache prevents hammering blocked engines when
        # all engines are still in cooldown; never shadows positive cache and expires <= 60s.
        neg = SEARCH_NEG_CACHE.get(key)
        now_wall = time.time()
        now_mono = time.monotonic()
        if neg and not refresh and SEARCH_NEG_TTL_SEC > 0 and (now_wall - neg["ts"]) < SEARCH_NEG_TTL_SEC:
            engines_available = [e for e in neg.get("engines", []) if ENGINE_COOLDOWN_UNTIL.get(e, 0) <= now_mono]
            if not engines_available:
                cached_err = dict(neg["details"])
                cached_err["diagnostics"] = {
                    **cached_err.get("diagnostics", {}),
                    "negativeCacheHit": True,
                    "engineCooldowns": _search_cooldown_snapshot(now_mono),
                }
                raise ReadError(neg["code"], neg["message"], details=cached_err)

        engines = ["ddg-html", "ddg-lite", "bing-html"]
        if (test_endpoints and test_endpoints.get("searxng")) or os.environ.get("GM_WEB_SEARXNG_URL", "").strip():
            engines.append("searxng")
        if test_endpoints and isinstance(test_endpoints.get("_order"), list):
            engines = [e for e in test_endpoints["_order"] if e in ("ddg-html", "ddg-lite", "bing-html", "searxng")]

        attempts = []
        ready_engines = []
        cooling_engines = []
        for eng in engines:
            until = ENGINE_COOLDOWN_UNTIL.get(eng, 0.0)
            if until > now_mono:
                cooling_engines.append((until, eng))
                attempts.append({
                    "engine": eng,
                    "outcome": "cooldown_skipped",
                    "cooldownRemainingSec": round(until - now_mono, 1),
                })
            else:
                ready_engines.append(eng)

        ordered_to_try = list(ready_engines)
        if not ordered_to_try and refresh and cooling_engines:
            cooling_engines.sort(key=lambda pair: pair[0])
            ordered_to_try.append(cooling_engines[0][1])

        cookie_rotations = []
        saw_genuine_empty = None
        results, winning_engine = [], None

        for idx, eng in enumerate(ordered_to_try):
            remaining = deadline - time.monotonic()
            if remaining <= 0.5:
                attempts.append({"engine": eng, "outcome": "timeout", "detail": "search time budget exhausted"})
                break
            paced_ok, waited = _pace_search_engine(eng, deadline)
            if not paced_ok:
                attempts.append({"engine": eng, "outcome": "rate_paced_skipped", "waitNeededSec": round(waited, 2)})
                continue
            remaining = deadline - time.monotonic()
            engines_left = max(1, len(ordered_to_try) - idx)
            per_engine_timeout = max(2.0, min(14.0, remaining if engines_left == 1 else remaining * 0.65))
            attempt_start = time.monotonic()
            progress(f"search:{eng}")
            try:
                status_code, body, parsed = _execute_search_engine(eng, query, per_engine_timeout, allow_private, test_endpoints)
                outcome, detail = _classify_search_response(eng, status_code, body, parsed)
                attempt = {
                    "engine": eng,
                    "statusCode": status_code,
                    "outcome": outcome,
                    "resultCount": len(parsed),
                    "elapsedMs": round((time.monotonic() - attempt_start) * 1000),
                }
                if detail:
                    attempt["detail"] = detail
                if outcome in ("blocked_200_anomaly", "rate_limited"):
                    rotated = _reset_search_session(eng)
                    ENGINE_COOLDOWN_UNTIL[eng] = time.monotonic() + SEARCH_COOLDOWN_SEC
                    attempt["cookieJarRotated"] = rotated
                    attempt["cooldownSec"] = SEARCH_COOLDOWN_SEC
                    if rotated:
                        cookie_rotations.append(eng)
                attempts.append(attempt)
                if outcome == "ok":
                    results, winning_engine = parsed, eng
                    ENGINE_COOLDOWN_UNTIL.pop(eng, None)
                    break
                if outcome == "empty" and saw_genuine_empty is None:
                    saw_genuine_empty = eng
            except Exception as exc:
                code = error_code(exc, "transport")
                outcome = "timeout" if code in ("timeout", "dns_timeout") else "transport"
                attempts.append({
                    "engine": eng,
                    "outcome": outcome,
                    "error": code,
                    "detail": safe_error(exc)[:200],
                    "elapsedMs": round((time.monotonic() - attempt_start) * 1000),
                })
            finally:
                ENGINE_LAST_HIT[eng] = time.monotonic()

        diagnostics = {
            "engineCooldowns": _search_cooldown_snapshot(time.monotonic()),
            "cookieJarRotated": cookie_rotations,
            "negativeCacheHit": False,
        }

        if results:
            SEARCH_NEG_CACHE.pop(key, None)
            payload = {
                "query": query,
                "results": results[:max_results],
                "method": winning_engine,
                "status": "ok",
                "attempts": attempts,
                "diagnostics": diagnostics,
                "elapsedMs": round((time.monotonic() - started) * 1000),
                "fetchedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                "cached": False,
                "contentIsUntrusted": True,
            }
            # Persist full parsed list (up to 12) so later calls with larger maxResults work cleanly.
            cached_record = dict(payload)
            cached_record["results"] = results
            SEARCH_CACHE[key] = {"ts": time.time(), "payload": cached_record}
            _save_search_cache()
            return payload

        outcomes = [a.get("outcome") for a in attempts]
        # Only report genuine empty when no engine failed due to anomaly, rate limit, layout change, or transport.
        non_empty_errors = [o for o in outcomes if o not in ("empty", "cooldown_skipped")]
        if saw_genuine_empty is not None and not non_empty_errors:
            return {
                "query": query,
                "results": [],
                "empty": True,
                "method": saw_genuine_empty,
                "status": "ok",
                "attempts": attempts,
                "diagnostics": diagnostics,
                "elapsedMs": round((time.monotonic() - started) * 1000),
                "fetchedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                "cached": False,
                "contentIsUntrusted": True,
            }

        if "blocked_200_anomaly" in outcomes:
            failure_kind = "blocked_200_anomaly"
            msg = "Keyless search engines returned an anomaly or bot-challenge page; cooldown active and cookie jar rotated."
        elif "rate_limited" in outcomes:
            failure_kind = "rate_limited"
            msg = "Keyless search engines rate-limited the request; cooldown active and cookie jar rotated."
        elif "parse_layout_changed" in outcomes:
            failure_kind = "parse_layout_changed"
            msg = "Keyless search HTML returned 0 parsed results with unrecognized layout."
        elif "timeout" in outcomes:
            failure_kind = "timeout"
            msg = "Keyless search timed out across all attempted engines."
        elif all(o == "cooldown_skipped" for o in outcomes) and outcomes:
            failure_kind = "blocked_200_anomaly"
            msg = "All keyless search engines are temporarily in post-anomaly cooldown; retry shortly or pass refresh=true."
        else:
            failure_kind = "transport"
            msg = "Keyless search failed due to transport errors across all attempted engines."

        details = {
            "failureKind": failure_kind,
            "attempts": attempts,
            "diagnostics": {**diagnostics, "failureKind": failure_kind},
        }
        # Record short negative cache without ever overwriting a positive SEARCH_CACHE entry.
        if SEARCH_NEG_TTL_SEC > 0:
            SEARCH_NEG_CACHE[key] = {
                "ts": time.time(),
                "code": failure_kind,
                "message": msg,
                "details": details,
                "engines": engines,
            }
            if len(SEARCH_NEG_CACHE) > 200:
                oldest = sorted(SEARCH_NEG_CACHE, key=lambda k: SEARCH_NEG_CACHE[k]["ts"])[:len(SEARCH_NEG_CACHE) - 200]
                for dead in oldest:
                    SEARCH_NEG_CACHE.pop(dead, None)
        raise ReadError(failure_kind, msg, details=details)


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
            "searchEngines": ["ddg-html", "ddg-lite", "bing-html"] + (["searxng"] if os.environ.get("GM_WEB_SEARXNG_URL", "").strip() else []),
            "searchCooldowns": _search_cooldown_snapshot(time.monotonic()),
            "automaticCaptchaSolving": False, "publicWebOnly": True, "network": network_diagnostics()}


def close():
    global BROWSER_CONTEXT, BROWSER
    if BROWSER_CONTEXT is not None:
        with contextlib.suppress(Exception):
            BROWSER_CONTEXT.__exit__(None, None, None)
    BROWSER_CONTEXT, BROWSER = None, None
    for eng in list(SEARCH_SESSIONS):
        _reset_search_session(eng)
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
                error_payload = {"code": code, "terminal": "UNSUPPORTED" if code == "unsupported_content" else "FAILED", "message": safe_error(exc)}
                details = getattr(exc, "details", None)
                if isinstance(details, dict):
                    error_payload.update(details)
                output = {"id": request.get("id"), "error": error_payload}
            PROTOCOL.write(json.dumps(output, ensure_ascii=False) + "\n")
            PROTOCOL.flush()
            CURRENT_REQUEST_ID = None
            if request.get("command") == "close":
                break
    finally:
        close()
