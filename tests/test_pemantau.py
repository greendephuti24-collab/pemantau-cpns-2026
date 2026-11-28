import copy
import json
import os
import tempfile
import unittest
from pathlib import Path

from pemantau.monitor import Monitor, fetch
from pemantau.store import Store, build_where, clean_params, jurusan_clause, normalize_rows


def row(i, instansi="Kementerian A", jumlah=2, jabatan="Analis", lokasi="Kota X",
        pend="S-1 AKUNTANSI | S-1 HUKUM", pengadaan="CPNS", grp="S-1/Sarjana"):
    return {
        "id": f"id-{i}", "event_id": "ev1", "nama_event": "Seleksi 2026", "instansi": instansi,
        "jenis_pengadaan": pengadaan, "jenis_formasi": "UMUM", "jabatan_kode": f"J{i}",
        "nama_jabatan": jabatan, "lokasi_formasi": lokasi, "jumlah": jumlah, "group_pendidikan": grp,
        "nama_pendidikan": pend, "periode": 1, "usia_min": 18, "usia_max": 35,
        "penghasilan_min": 5000000, "penghasilan_max": 7000000, "is_butuh_str": None,
        "is_disabilitas": None, "jobdesc": "Tugas",
        "persyaratan": [{"id": "x", "nama": "KTP", "mandatory": 1}],
    }


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.store = Store(Path(self.tmp.name) / "t.db")

    def tearDown(self):
        self.store.close()
        self.tmp.cleanup()

    def ingest(self, raw, h="h"):
        recs, sy = normalize_rows(raw)
        return self.store.ingest(recs, sy, {"source": "test", "body_hash": h})


class TestIngest(Base):
    def test_baseline_has_no_changes(self):
        res = self.ingest([row(1), row(2)])
        self.assertTrue(res["baseline"])
        self.assertEqual((res["n_baru"], res["n_dihapus"], res["n_ubah"]), (0, 0, 0))
        self.assertEqual(res["total_jumlah"], 4)
        self.assertEqual(self.store.run_changes(res["run_id"])["groups"], [])

    def test_diff_new_removed_changed_and_instansi(self):
        base = [row(1), row(2), row(3)]
        self.ingest(base)
        nxt = copy.deepcopy(base)
        nxt.pop(0)                                   # row 1 dihapus
        nxt[0]["jumlah"] = 9                         # row 2 berubah
        nxt.append(row(4, instansi="Badan B", jumlah=5))  # instansi baru
        res = self.ingest(nxt, "h2")
        self.assertEqual((res["n_baru"], res["n_dihapus"], res["n_ubah"]), (1, 1, 1))
        self.assertEqual(res["instansi_baru"], [("Badan B", 5, 1)])
        types = {g["type"] for g in self.store.run_changes(res["run_id"])["groups"]}
        self.assertEqual(types, {"baru", "dihapus", "jumlah", "instansi_baru"})
        s = self.store.summary()
        self.assertEqual((s["formasi"], s["jumlah"], s["instansi_count"]), (3, 9 + 2 + 5, 2))

    def test_reactivated_row_counts_as_new(self):
        self.ingest([row(1), row(2)])
        self.ingest([row(2)], "h2")
        res = self.ingest([row(1), row(2)], "h3")
        self.assertEqual(res["n_baru"], 1)

    def test_empty_payload_rejected_and_state_kept(self):
        self.ingest([row(1)])
        with self.assertRaises(ValueError):
            self.store.ingest([], {}, {})
        self.assertEqual(self.store.summary()["formasi"], 1)

    def test_duplicate_natural_keys_get_distinct_keys(self):
        a, b = row(1), row(1)
        a["id"], b["id"] = "a", "b"
        recs, _ = normalize_rows([a, b])
        self.assertEqual(len({r["key"] for r in recs}), 2)

    def test_syarat_dedup_and_detail(self):
        self.ingest([row(1), row(2)])
        n = self.store._one("SELECT COUNT(*) n FROM syarat")["n"]
        self.assertEqual(n, 1)
        key = self.store.list_formasi({})["items"][0]["key"]
        d = self.store.get_formasi(key)
        self.assertEqual(d["persyaratan"][0]["nama"], "KTP")


class TestFilters(Base):
    def setUp(self):
        super().setUp()
        self.ingest([
            row(1, jabatan="Analis Anggaran", pend="S-1 AKUNTANSI | D-IV AKUNTANSI"),
            row(2, instansi="Badan B", jabatan="Penjaga", pend="SMA IPA | SMK", grp="SLTA | SLTA Kejuruan", lokasi="Kab. Y"),
            row(3, jabatan="Guru", pengadaan="PPPK Guru", pend=None, grp=None),
        ])

    def n(self, **p):
        return self.store.count_matching(clean_params(p))[0]

    def test_filters(self):
        self.assertEqual(self.n(q="analis"), 1)
        self.assertEqual(self.n(q="kab y"), 1)
        self.assertEqual(self.n(instansi="Badan B"), 1)
        self.assertEqual(self.n(pengadaan="PPPK Guru"), 1)
        self.assertEqual(self.n(jurusan="akuntansi"), 1)
        self.assertEqual(self.n(jurusan="sma/smk"), 1)      # alias ke SLTA
        self.assertEqual(self.n(jurusan="akuntansi|slta"), 2)   # ATAU
        self.assertEqual(self.n(jurusan="d4"), 1)
        self.assertEqual(self.n(jenjang="slta"), 1)

    def test_like_escaping(self):
        self.assertEqual(self.n(q="100%"), 0)
        self.assertEqual(self.n(q="_"), 0)

    def test_sql_injection_is_inert(self):
        self.assertEqual(self.n(q="'; DROP TABLE formasi; --"), 0)
        self.assertEqual(self.store.summary()["formasi"], 3)

    def test_jurusan_summary_and_list(self):
        s = self.store.jurusan_summary({"jurusan": "akuntansi"})
        self.assertEqual((s["formasi"], s["jumlah"]), (1, 2))
        out = self.store.list_formasi({}, "jumlah", 1, 2)
        self.assertEqual((out["total"], len(out["items"])), (3, 2))

    def test_baru_filter_excludes_baseline(self):
        self.assertEqual(self.n(baru="7"), 0)
        self.ingest([row(i) for i in range(1, 5)], "h2")
        self.assertGreaterEqual(self.n(baru="7"), 1)

    def test_clean_params(self):
        self.assertEqual(clean_params({"q": " x ", "foo": 1, "instansi": ""}), {"q": "x"})
        self.assertIsNone(jurusan_clause("  |  ")[0])


class TestWatchAndMonitor(Base):
    def make_monitor(self, path):
        cfg = {"interval_minutes": 30, "source_url": Path(path).as_uri(), "notify_command": False,
               "webhook_url": "", "fetch_timeout_seconds": 10}
        return Monitor(self.store, cfg)

    def write(self, rows, name="spf.json"):
        p = Path(self.tmp.name) / name
        p.write_text(json.dumps({"status": 200, "error": False, "message": "success", "data": rows}))
        return p

    def test_fetch_validates_payload(self):
        p = Path(self.tmp.name) / "bad.json"
        p.write_text(json.dumps({"error": True, "message": "gagal", "data": []}))
        with self.assertRaises(ValueError):
            fetch(p.as_uri())

    def test_full_cycle_with_alerts(self):
        base = [row(1), row(2)]
        path = self.write(base)
        mon = self.make_monitor(path)
        self.assertTrue(mon.run_once()["baseline"])
        self.assertTrue(mon.run_once()["unchanged"])           # isi sama -> tidak diproses ulang

        self.store.add_watch("Akuntansi", {"jurusan": "akuntansi"})
        self.store.add_watch("Papua", {"lokasi": "papua"})
        with self.assertRaises(ValueError):
            self.store.add_watch("kosong", {})

        nxt = base + [row(3, instansi="Badan B", lokasi="Kota Jayapura Papua")]
        self.write(nxt)
        res = mon.run_once()
        self.assertEqual(res["n_baru"], 1)
        kinds = sorted((a["kind"], a["title"]) for a in self.store.list_alerts())
        self.assertEqual([k for k, _ in kinds], ["instansi", "watch", "watch"])
        self.assertEqual(self.store.unseen_alerts()["n"], 3)
        self.store.mark_alerts_seen()
        self.assertEqual(self.store.unseen_alerts()["n"], 0)
        w = {x["label"]: x for x in self.store.list_watches()}
        self.assertEqual((w["Papua"]["total"], w["Papua"]["baru"]), (1, 1))

    def test_failure_is_recorded_and_data_kept(self):
        path = self.write([row(1)])
        mon = self.make_monitor(path)
        mon.run_once()
        os.remove(path)
        res = mon.run_once()
        self.assertFalse(res["ok"])
        self.assertEqual(self.store.last_run()["ok"], 0)
        self.assertEqual(self.store.summary()["formasi"], 1)

    def test_busy_lock(self):
        mon = self.make_monitor(self.write([row(1)]))
        mon._run_lock.acquire()
        self.assertEqual(mon.run_once(), {"busy": True})
        mon._run_lock.release()


if __name__ == "__main__":
    unittest.main()
