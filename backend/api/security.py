"""Request guards for an unauthenticated app served on a local machine.

Fotoxi has no login, so its protection against *web pages* (as opposed to
other machines on the network, see issue #66) comes from two checks:

* **Host check (DNS rebinding).** A malicious site can point its own domain
  at 127.0.0.1 and then read the API as "same origin". Requests are only
  served when the ``Host`` header names something a rebinding attacker
  cannot answer DNS for: an IP literal, ``localhost`` / ``*.localhost``,
  ``*.ts.net`` (Tailscale's DNS), this machine's own hostname (short and
  ``.local``), or a name listed in the ``FOTOXI_TRUSTED_HOSTS`` environment
  variable (comma-separated, e.g. a MagicDNS short name or a proxy domain).
  Other single-label and ``.local`` names are refused: a LAN attacker can
  answer for those via mDNS or a DHCP search domain.
* **Origin check (CSRF, cross-site WebSocket).** State-changing requests and
  WebSocket handshakes coming from a browser must originate from the page
  itself. Requests without an ``Origin`` header (curl, the CLI) are allowed.
  Behind a reverse proxy that rewrites ``Host``, list the public name in
  ``FOTOXI_TRUSTED_HOSTS`` so its pages may still make changes.

Responses also get anti-framing and no-sniff headers.
"""
from __future__ import annotations

import ipaddress
import json
import os
import socket
from typing import Optional
from urllib.parse import urlsplit

SAFE_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})
_TRUSTED_SUFFIXES = (".localhost", ".ts.net")
_LOOPBACK_NAMES = frozenset({"localhost", "127.0.0.1", "::1"})

SECURITY_HEADERS = [
    (b"x-content-type-options", b"nosniff"),
    (b"x-frame-options", b"DENY"),
    (b"content-security-policy", b"frame-ancestors 'none'"),
]


def _hostname(netloc: str) -> Optional[str]:
    """Return the lower-cased host part of ``host[:port]``, or None if malformed."""
    if not netloc:
        return None
    try:
        parts = urlsplit("//" + netloc)
        parts.port  # raises ValueError on a malformed port
    except ValueError:
        return None
    return parts.hostname


def _own_hostnames() -> set[str]:
    short = socket.gethostname().lower().split(".")[0]
    return {short, f"{short}.local"} if short else set()


def _extra_trusted_hosts() -> set[str]:
    raw = os.environ.get("FOTOXI_TRUSTED_HOSTS", "")
    return {h.strip().lower() for h in raw.split(",") if h.strip()}


def host_is_trusted(host_header: str) -> bool:
    """True when the Host header cannot have come from a DNS-rebinding attack."""
    name = _hostname(host_header)
    if not name:
        return False
    try:
        ipaddress.ip_address(name)
        return True
    except ValueError:
        pass
    if name == "localhost" or name.endswith(_TRUSTED_SUFFIXES):
        return True
    return name in _own_hostnames() or name in _extra_trusted_hosts()


def origin_is_allowed(origin: Optional[str], host_header: str, fetch_site: Optional[str]) -> bool:
    """True when a state-changing request may proceed.

    Same-origin requests pass. So do requests from a loopback origin (the Vite
    dev server on another port), since a page there already runs locally.
    """
    if origin is None:
        # Browsers always send Origin on cross-site POST/PUT/PATCH/DELETE;
        # Sec-Fetch-Site is a second signal where Origin was stripped.
        return fetch_site != "cross-site"
    if origin == "null":
        return False
    try:
        parts = urlsplit(origin)
    except ValueError:
        return False
    if parts.netloc.lower() == host_header.lower():
        return True
    # A reverse proxy that rewrites Host (so Origin no longer matches it) is
    # supported by listing the public name in FOTOXI_TRUSTED_HOSTS.
    return parts.hostname in _LOOPBACK_NAMES or parts.hostname in _extra_trusted_hosts()


class LocalRequestGuard:
    """ASGI middleware applying the host/origin checks and security headers."""

    def __init__(self, app) -> None:
        self.app = app

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] not in ("http", "websocket"):
            await self.app(scope, receive, send)
            return

        headers = {
            k.decode("latin-1").lower(): v.decode("latin-1")
            for k, v in scope.get("headers", [])
        }
        host = headers.get("host", "")
        is_ws = scope["type"] == "websocket"

        reason = None
        if not host_is_trusted(host):
            reason = "Untrusted Host header"
        elif is_ws or scope["method"] not in SAFE_METHODS:
            if not origin_is_allowed(headers.get("origin"), host, headers.get("sec-fetch-site")):
                reason = "Cross-origin request blocked"

        if reason is not None:
            if is_ws:
                await send({"type": "websocket.close", "code": 1008})
            else:
                body = json.dumps({"detail": reason}).encode()
                await send({
                    "type": "http.response.start",
                    "status": 403,
                    "headers": [
                        (b"content-type", b"application/json"),
                        (b"content-length", str(len(body)).encode()),
                        *SECURITY_HEADERS,
                    ],
                })
                await send({"type": "http.response.body", "body": body})
            return

        if is_ws:
            await self.app(scope, receive, send)
            return

        async def send_with_headers(message) -> None:
            if message["type"] == "http.response.start":
                message = dict(message)
                message["headers"] = [*message.get("headers", []), *SECURITY_HEADERS]
            await send(message)

        await self.app(scope, receive, send_with_headers)
