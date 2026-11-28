import json
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

from pemantau import config
from pemantau.monitor import Monitor
from pemantau.server import serve
from pemantau.store import Store, normalize_rows


def sample_rows():
    return [
        {
            "id": "id-1", "event_id": "ev1", "nama_event": "Seleksi CASN Nasional 2026",
            "instansi": "Kementerian Kehutanan", "jenis_pengadaan": "CPNS",
            "jenis_formasi": "UMUM", "jabatan_kode": "J1", "nama_jabatan": "Analis Anggaran",
            "lokasi_formasi": "Jakarta Pusat", "jumlah": 10,
            "group_pendidikan": "S-1/Sarjana", "nama_pendidikan": "S-1 AKUNTANSI | S-1 EKONOMI",
            "periode": 1, "usia_min": 18, "usia_max": 35,
            "penghasilan_min": 6500000, "penghasilan_max": 8500000,
            "is_butuh_str": None, "is_disabilitas": 1, "jobdesc": "Menyusun anggaran.",
            "persyaratan": [{"id": "p1", "nama": "Ijazah asli", "mandatory": 1}],
        },
        {
            "id": "id-2", "event_id": "ev1", "nama_event": "Seleksi CASN Nasional 2026",
            "instansi": "Badan Gizi Nasional", "jenis_pengadaan": "CPNS",
            "jenis_formasi": "UMUM", "jabatan_kode": "J2", "nama_jabatan": "Pranata Komputer",
            "lokasi_formasi": "Kota Bandung", "jumlah": 5,
            "group_pendidikan": "Diploma III/Sarjana Muda", "nama_pendidikan": "D-III TEKNIK INFORMATIKA",
            "periode": 1, "usia_min": 18, "usia_max": 35,
            "penghasilan_min": 5500000, "penghasilan_max": 7000000,
            "is_butuh_str": None, "is_disabilitas": None, "jobdesc": "Mengelola sistem.",
            "persyaratan": [{"id": "p2", "nama": "KTP asli", "mandatory": 1}],
        },
    ]


class TestServer(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.store = Store(Path(self.tmp.name) / "srv.db")
        recs, sy = normalize_rows(sample_rows())
        self.store.ingest(recs, sy, {"source": "test", "body_hash": "abc"})
        self.cfg = config.load(Path(self.tmp.name) / "none.json")
        self.cfg["notify_command"] = False
        self.monitor = Monitor(self.store, self.cfg)
        self.httpd = serve(self.store, self.monitor, self.cfg, "127.0.0.1", 0)
        self.port = self.httpd.server_address[1]
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.store.close()
        self.tmp.cleanup()

    def req(self, path, method="GET", body=None, headers=None):
        url = f"http://127.0.0.1:{self.port}{path}"
        hdrs = dict(headers or {})
        data = None
        if body is not None:
            data = json.dumps(body).encode()
            hdrs.setdefault("Content-Type", "application/json")
        r = urllib.request.Request(url, data=data, method=method, headers=hdrs)
        with urllib.request.urlopen(r, timeout=5) as resp:
            raw = resp.read()
            ct = resp.headers.get("Content-Type", "")
            return resp.status, json.loads(raw) if "json" in ct else raw.decode()

    def test_static_files(self):
        st, html = self.req("/")
        self.assertEqual(st, 200)
        self.assertIn("Pemantau Formasi CPNS", html)
        st, js = self.req("/app.js")
        self.assertEqual(st, 200)
        self.assertIn("viewInstansi", js)
        st, css = self.req("/app.css")
        self.assertEqual(st, 200)
        self.assertIn("--navy", css)

    def test_read_endpoints(self):
        _, st = self.req("/api/status")
        self.assertFalse(st["running"])
        _, sm = self.req("/api/summary")
        self.assertEqual((sm["formasi"], sm["jumlah"], sm["instansi_count"]), (2, 15, 2))
        _, fc = self.req("/api/facets")
        self.assertEqual(len(fc["instansi"]), 2)
        _, jd = self.req("/api/jadwal")
        self.assertGreaterEqual(len(jd["items"]), 2)
        _, jr = self.req("/api/jurusan?jurusan=akuntansi")
        self.assertEqual((jr["formasi"], jr["jumlah"]), (1, 10))
        _, ls = self.req("/api/formasi?q=komputer")
        self.assertEqual(ls["total"], 1)
        key = ls["items"][0]["key"]
        _, dt = self.req(f"/api/formasi/{key}")
        self.assertEqual(dt["nama_jabatan"], "Pranata Komputer")
        self.assertEqual(dt["persyaratan"][0]["nama"], "KTP asli")
        _, runs = self.req("/api/runs")
        self.assertEqual(len(runs["items"]), 1)

    def test_watch_crud_and_alerts(self):
        _, created = self.req("/api/watches", method="POST",
                              body={"label": "Akuntansi", "params": {"jurusan": "akuntansi"}})
        wid = created["id"]
        _, ws = self.req("/api/watches")
        self.assertEqual(len(ws["items"]), 1)
        self.assertEqual(ws["items"][0]["jumlah"], 10)
        _, ok = self.req(f"/api/watches/{wid}", method="DELETE")
        self.assertTrue(ok["ok"])
        _, ws2 = self.req("/api/watches")
        self.assertEqual(ws2["items"], [])
        _, seen = self.req("/api/alerts/seen", method="POST", body={})
        self.assertTrue(seen["ok"])

    def test_security_guards(self):
        # POST tanpa Content-Type JSON ditolak (415)
        with self.assertRaises(urllib.error.HTTPError) as ctx:
            self.req("/api/alerts/seen", method="POST", headers={"Content-Type": "text/plain"})
        self.assertEqual(ctx.exception.code, 415)
        # Path traversal diblokir (404)
        with self.assertRaises(urllib.error.HTTPError) as ctx:
            self.req("/../config.json")
        self.assertEqual(ctx.exception.code, 404)


if __name__ == "__main__":
    unittest.main()
