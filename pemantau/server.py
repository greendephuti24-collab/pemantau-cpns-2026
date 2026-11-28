"""Server HTTP (stdlib saja): API JSON + berkas statis antarmuka web."""

import gzip
import json
import mimetypes
import re
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

from .config import ROOT
from .store import clean_params

WEB = ROOT / "web"
LOOPBACK = {"localhost", "127.0.0.1", "::1"}
MIN_REFRESH_GAP = 60  # detik antar pengecekan manual


class ApiError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status, self.message = status, message


def make_handler(store, monitor, cfg, loopback_only):
    state = {"last_manual": 0.0}

    class Handler(BaseHTTPRequestHandler):
        server_version = "PemantauCPNS/1.0"
        protocol_version = "HTTP/1.1"

        def log_message(self, fmt, *args):
            if cfg.get("verbose"):
                super().log_message(fmt, *args)

        # ---------- helpers ----------
        def _json(self, obj, status=200):
            body = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            if len(body) > 1024 and "gzip" in self.headers.get("Accept-Encoding", ""):
                body = gzip.compress(body, 5)
                self.send_header("Content-Encoding", "gzip")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _guard(self, method="GET"):
            host = urlparse("//" + self.headers.get("Host", "")).hostname or ""
            if loopback_only and host not in LOOPBACK:
                raise ApiError(403, "Host tidak diizinkan.")
            if method != "GET":
                origin = self.headers.get("Origin")
                if origin and urlparse(origin).netloc != self.headers.get("Host"):
                    raise ApiError(403, "Origin tidak diizinkan.")
                if method == "POST" and "application/json" not in self.headers.get("Content-Type", ""):
                    raise ApiError(415, "Gunakan Content-Type: application/json.")

        def _body(self):
            n = int(self.headers.get("Content-Length") or 0)
            if n > 65536:
                raise ApiError(413, "Permintaan terlalu besar.")
            try:
                return json.loads(self.rfile.read(n) or b"{}")
            except ValueError:
                raise ApiError(400, "JSON tidak valid.")

        def _dispatch(self, method):
            u = urlparse(self.path)
            q = {k: v[0] for k, v in parse_qs(u.query).items()}
            try:
                self._guard(method)
                if u.path.startswith("/api/"):
                    self._json(self._api(method, u.path[5:], q))
                elif method == "GET":
                    self._static(u.path)
                else:
                    raise ApiError(405, "Metode tidak didukung.")
            except ApiError as e:
                self._json({"error": e.message}, e.status)
            except (BrokenPipeError, ConnectionResetError):
                pass
            except Exception as e:  # jangan bocorkan stack trace ke klien
                self.log_error("error: %r", e)
                self._json({"error": "Terjadi kesalahan di server."}, 500)

        do_GET = lambda self: self._dispatch("GET")
        do_POST = lambda self: self._dispatch("POST")
        do_DELETE = lambda self: self._dispatch("DELETE")

        # ---------- statis ----------
        def _static(self, path):
            rel = "index.html" if path in ("", "/") else unquote(path).lstrip("/")
            f = (WEB / rel).resolve()
            if WEB.resolve() not in f.parents or not f.is_file():
                raise ApiError(404, "Tidak ditemukan.")
            data = f.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", (mimetypes.guess_type(f.name)[0] or "application/octet-stream")
                             + ("; charset=utf-8" if f.suffix in (".html", ".js", ".css") else ""))
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        # ---------- API ----------
        def _api(self, method, path, q):
            def page_args():
                return q.get("sort", "jumlah"), int(q.get("page", 1) or 1), int(q.get("size", 25) or 25)

            if method == "GET":
                if path == "status":
                    return monitor.status()
                if path == "summary":
                    return store.summary()
                if path == "facets":
                    return store.facets()
                if path == "jadwal":
                    return {"items": cfg["jadwal"], "target_instansi": cfg["target_instansi"],
                            "official_url": cfg["official_url"]}
                if path == "formasi":
                    sort, page, size = page_args()
                    return store.list_formasi(clean_params(q), sort, page, size)
                m = re.fullmatch(r"formasi/([0-9a-f]{40})", path)
                if m:
                    row = store.get_formasi(m.group(1))
                    if not row:
                        raise ApiError(404, "Formasi tidak ditemukan.")
                    return row
                if path == "jurusan":
                    return store.jurusan_summary(clean_params(q))
                if path == "runs":
                    return {"items": store.recent_runs(int(q.get("limit", 40) or 40))}
                m = re.fullmatch(r"runs/(\d+)/changes", path)
                if m:
                    return store.run_changes(int(m.group(1)), q.get("type"), q.get("instansi"),
                                             int(q.get("limit", 30) or 30), int(q.get("offset", 0) or 0))
                if path == "watches":
                    return {"items": store.list_watches()}
                if path == "alerts":
                    return {"items": store.list_alerts()}
            elif method == "POST":
                if path == "refresh":
                    if monitor.running:
                        return {"started": False, "running": True}
                    if time.time() - state["last_manual"] < MIN_REFRESH_GAP:
                        raise ApiError(429, "Tunggu sebentar sebelum memperbarui lagi.")
                    state["last_manual"] = time.time()
                    return {"started": monitor.trigger(), "running": True}
                if path == "watches":
                    body = self._body()
                    try:
                        wid = store.add_watch(body.get("label"), body.get("params") or {})
                    except ValueError as e:
                        raise ApiError(400, str(e))
                    return {"id": wid}
                if path == "alerts/seen":
                    store.mark_alerts_seen()
                    return {"ok": True}
            elif method == "DELETE":
                m = re.fullmatch(r"watches/(\d+)", path)
                if m:
                    if not store.delete_watch(int(m.group(1))):
                        raise ApiError(404, "Pantauan tidak ditemukan.")
                    return {"ok": True}
            raise ApiError(404, "Endpoint tidak ditemukan.")

    return Handler


def serve(store, monitor, cfg, host, port):
    loopback_only = host in ("127.0.0.1", "localhost", "::1")
    httpd = ThreadingHTTPServer((host, port), make_handler(store, monitor, cfg, loopback_only))
    httpd.daemon_threads = True
    return httpd
