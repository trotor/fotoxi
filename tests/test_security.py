"""Tests for the host/origin request guard and folder-prefix matching."""
from __future__ import annotations

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select

from backend.api.security import host_is_trusted, origin_is_allowed
from backend.config import Config
from backend.db.models import Image
from backend.db.queries import search_images
from backend.main import create_app


# ---------------------------------------------------------------------------
# Pure helpers
# ---------------------------------------------------------------------------


@pytest.fixture(autouse=True)
def _hostname(monkeypatch):
    monkeypatch.setattr("backend.api.security.socket.gethostname", lambda: "mymac")
    monkeypatch.delenv("FOTOXI_TRUSTED_HOSTS", raising=False)


@pytest.mark.parametrize("host", [
    "localhost:8001", "127.0.0.1:8001", "[::1]:8001", "100.124.1.2:8001",
    "192.168.1.10", "mymac:8001", "mymac.local:8001",
    "myhost.tail1234.ts.net", "foo.localhost:5173",
])
def test_trusted_hosts(host):
    assert host_is_trusted(host)


@pytest.mark.parametrize("host", [
    "", "attacker.example", "evil.com:8001", "localhost:notaport",
    # A LAN attacker can answer for these via mDNS / a DHCP search domain
    "printer.local", "intranet:8001", "test",
])
def test_untrusted_hosts(host):
    assert not host_is_trusted(host)


def test_magicdns_short_name_via_env(monkeypatch):
    assert not host_is_trusted("myhost:8001")
    monkeypatch.setenv("FOTOXI_TRUSTED_HOSTS", "myhost")
    assert host_is_trusted("myhost:8001")


def test_extra_trusted_host_from_env(monkeypatch):
    assert not host_is_trusted("photos.example.org")
    monkeypatch.setenv("FOTOXI_TRUSTED_HOSTS", "photos.example.org, other.example")
    assert host_is_trusted("photos.example.org:443")


def test_origin_rules(monkeypatch):
    assert origin_is_allowed(None, "localhost:8001", None)               # curl / CLI
    assert not origin_is_allowed(None, "localhost:8001", "cross-site")
    assert origin_is_allowed("http://myhost:8001", "myhost:8001", None)      # same origin
    assert origin_is_allowed("http://localhost:5173", "localhost:8001", None)  # vite dev
    assert not origin_is_allowed("https://evil.example", "localhost:8001", None)
    assert not origin_is_allowed("null", "localhost:8001", None)
    # Proxy that rewrites Host: allowed only once the public name is trusted
    assert not origin_is_allowed("https://myhost.tail1.ts.net", "127.0.0.1:8001", None)
    monkeypatch.setenv("FOTOXI_TRUSTED_HOSTS", "myhost.tail1.ts.net")
    assert origin_is_allowed("https://myhost.tail1.ts.net", "127.0.0.1:8001", None)


# ---------------------------------------------------------------------------
# Middleware, end to end
# ---------------------------------------------------------------------------


@pytest_asyncio.fixture
async def app():
    return await create_app(config=Config(db_path=":memory:"))


@pytest_asyncio.fixture
async def client(app):
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://localhost:8001") as ac:
        yield ac


async def test_cross_origin_post_is_blocked(client):
    resp = await client.post("/api/indexer/stop", headers={"Origin": "https://evil.example"})
    assert resp.status_code == 403


async def test_same_origin_and_originless_post_allowed(client):
    resp = await client.post("/api/indexer/stop", headers={"Origin": "http://localhost:8001"})
    assert resp.status_code == 200
    resp = await client.post("/api/indexer/stop")
    assert resp.status_code == 200


async def test_cross_origin_get_still_allowed(client):
    resp = await client.get("/api/version", headers={"Origin": "https://evil.example"})
    assert resp.status_code == 200


async def test_rebound_host_is_blocked(client):
    resp = await client.get("/api/version", headers={"Host": "attacker.example:8001"})
    assert resp.status_code == 403


async def test_security_headers_present(client):
    resp = await client.get("/api/version")
    assert resp.headers["x-content-type-options"] == "nosniff"
    assert resp.headers["x-frame-options"] == "DENY"


def test_cross_origin_websocket_rejected(app):
    from starlette.testclient import TestClient
    from starlette.websockets import WebSocketDisconnect

    with TestClient(app, base_url="http://localhost:8001") as tc:
        with pytest.raises(WebSocketDisconnect):
            with tc.websocket_connect("ws://localhost:8001/api/ws", headers={"Origin": "https://evil.example"}):
                pass
        with tc.websocket_connect("ws://localhost:8001/api/ws", headers={"Origin": "http://localhost:8001"}):
            pass


# ---------------------------------------------------------------------------
# Folder prefix matching (search filter + exclude route)
# ---------------------------------------------------------------------------


async def _add(app, *paths: str) -> None:
    async with app.state.session_factory() as session:
        for p in paths:
            session.add(Image(file_path=p, file_name=p.rsplit("/", 1)[1],
                              file_size=1, file_mtime=0.0, status="indexed"))
        await session.commit()


async def test_folder_filter_ignores_siblings_and_wildcards(app):
    await _add(app, "/p/2020/a.jpg", "/p/2020/sub/b.jpg", "/p/2020-old/c.jpg", "/p/2X20/d.jpg")
    async with app.state.session_factory() as session:
        images, total = await search_images(session, folder="/p/2020")
        assert sorted(i.file_name for i in images) == ["a.jpg", "b.jpg"]
        _, total = await search_images(session, folder="/p/2_20")
        assert total == 0


async def test_exclude_folder_rejects_only_that_folder(app, client):
    await _add(app, "/p/2020/a.jpg", "/p/2020-old/c.jpg")
    resp = await client.post("/api/folders/exclude", json={"path": "/p/2020"})
    assert resp.status_code == 200
    assert resp.json()["rejected_count"] == 1
    async with app.state.session_factory() as session:
        rows = (await session.execute(select(Image.file_name, Image.status))).all()
    assert dict(rows) == {"a.jpg": "rejected", "c.jpg": "indexed"}


@pytest.mark.parametrize("path", ["", "/", "relative/dir"])
async def test_exclude_folder_rejects_bad_paths(client, path):
    resp = await client.post("/api/folders/exclude", json={"path": path})
    assert resp.status_code == 400
