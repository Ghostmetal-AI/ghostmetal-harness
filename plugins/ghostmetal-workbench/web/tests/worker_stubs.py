"""Offline-only test imports. Any network/browser attempt fails immediately."""
import socket
import sys
import types
import urllib.request


def forbidden(*args, **kwargs):
    raise AssertionError("NETWORK_OR_BROWSER_FORBIDDEN_IN_STATE_TEST")


def install():
    socket.create_connection = forbidden
    socket.getaddrinfo = forbidden
    socket.socket.connect = forbidden
    urllib.request.urlopen = forbidden
    urllib.request.getproxies = lambda: {}
    for name in ("lxml", "lxml.html", "scrapling", "scrapling.fetchers", "camoufox", "camoufox.sync_api", "camoufox.pkgman", "camoufox.addons"):
        module = types.ModuleType(name)
        module.__path__ = []
        sys.modules[name] = module
    sys.modules["lxml"].html = sys.modules["lxml.html"]
    sys.modules["lxml.html"].fromstring = forbidden

    class Session:
        def __init__(self, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

        get = forbidden
        post = forbidden

    sys.modules["scrapling.fetchers"].FetcherSession = Session
    sys.modules["camoufox.sync_api"].Camoufox = forbidden
    sys.modules["camoufox.pkgman"].camoufox_path = lambda: "/offline-test-browser-not-installed"
    sys.modules["camoufox.addons"].DefaultAddons = type("DefaultAddons", (), {})
