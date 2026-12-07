"""Serve the checked-in assets and HTTP routes using the local test harness."""
from html.parser import HTMLParser
import json
import os
from pathlib import Path
import socket
from subprocess import PIPE, Popen
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]

class Page(HTMLParser):
    def __init__(self):
        super().__init__()
        self.ids = set()
        self.scripts = []
        self.hrefs = []

    def handle_starttag(self, tag, attributes):
        attrs = dict(attributes)
        if "id" in attrs:
            assert attrs["id"] not in self.ids
            self.ids.add(attrs["id"])
        if tag == "script" and "src" in attrs:
            self.scripts.append(attrs["src"])
        if "href" in attrs:
            self.hrefs.append(attrs["href"])

with socket.socket() as probe:
    probe.bind(("127.0.0.1", 0))
    port = probe.getsockname()[1]

config = dict(os.environ, GAMAZ_TEST_PORT=str(port))
with Popen(["node", "tests/local.js"], cwd=ROOT, env=config, text=True, stdout=PIPE) as server:
    try:
        host = server.stdout.readline().strip()
        assert host == f"http://localhost:{port}"
        def get(path):
            with urlopen(f"{host}/{path}", timeout=5) as response:
                assert response.status == 200
                return response.read()

        for name, script, ids in [
            ("index", "shop.js", {"catalog", "support", "checkout", "checkout-status"}),
            ("cliente", "customer.js", {"content", "register", "prefix", "login"}),
            ("panel-admin", "backoffice.js?v=inventario-5", {"private", "login", "content"}),
            ("admin", None, {"editor", "status"}),
        ]:
            page = Page()
            page.feed(get(f"{name}.html").decode())
            assert ids <= page.ids
            assert script is None or script in page.scripts
            for asset in page.scripts:
                get(asset)
            if name in {"index", "cliente"}:
                assert not any("admin.html" in url for url in page.hrefs)
                if name == "cliente":
                    assert any("streaming-gamaz-hogar.pages.dev" in url for url in page.hrefs)

        products = json.loads(get("api/catalog"))
        assert len(products) == 8
        for product in products:
            get(product["image"])
        assert json.loads(get("api/region"))["country"] == "CO"
        print("HTTP local: páginas, scripts, logos, ocho imágenes y API verificados.")
    finally:
        server.terminate()
