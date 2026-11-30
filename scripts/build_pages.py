"""Bangun situs statis untuk GitHub Pages dari database pemantau (atau langsung dari API BKN)."""

import argparse
import hashlib
import json
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from pemantau import config
from pemantau.monitor import Monitor
from pemantau.store import Store

FORMASI_FIELDS = [
    "key", "instansi", "nama_event", "jenis_pengadaan", "jenis_formasi", "jabatan_kode",
    "nama_jabatan", "lokasi", "jumlah", "group_pendidikan", "nama_pendidikan",
    "usia_min", "usia_max", "gaji_min", "gaji_max", "butuh_str", "disabilitas",
    "jobdesc", "syarat_hash", "first_ts", "first_baseline",
]


def dump_json(path, obj):
    path.write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def build(out_dir, db_path, cfg, do_fetch=False, source=None):
    if source:
        cfg["source_url"] = source
    store = Store(db_path)
    monitor = Monitor(store, cfg)
    try:
        if do_fetch or not store.last_ok_run():
            res = monitor.run_once("pages")
            if not res.get("ok") and not store.last_ok_run():
                raise RuntimeError(f"Gagal mengambil data awal: {res.get('error')}")

        out = Path(out_dir)
        data_out = out / "data"
        data_out.mkdir(parents=True, exist_ok=True)

        pantau_source = ROOT / "docs" / "pantau-formasi"
        pantau_output = out / pantau_source.name
        if pantau_output.resolve() != pantau_source:
            shutil.copytree(pantau_source, pantau_output, dirs_exist_ok=True)


        # Salin aset web + tambahkan cache-buster ?v=<hash> agar browser HP langsung memuat versi terbaru
        for name in ("app.css", "app.js"):
            shutil.copy2(ROOT / "web" / name, out / name)
        v_css = hashlib.sha1((ROOT / "web" / "app.css").read_bytes()).hexdigest()[:8]
        v_js = hashlib.sha1((ROOT / "web" / "app.js").read_bytes()).hexdigest()[:8]
        html = (ROOT / "web" / "index.html").read_text(encoding="utf-8")
        html = html.replace("./app.css", f"./app.css?v={v_css}").replace("./app.js", f"./app.js?v={v_js}")
        (out / "index.html").write_text(html, encoding="utf-8")
        (out / ".nojekyll").write_text("", encoding="utf-8")

        # Ekspor data ringkasan
        st = monitor.status()
        st["static"] = True
        st["running"] = False
        dump_json(data_out / "status.json", st)
        dump_json(data_out / "summary.json", store.summary())
        dump_json(data_out / "facets.json", store.facets())
        dump_json(data_out / "jadwal.json", {
            "items": cfg["jadwal"],
            "target_instansi": cfg["target_instansi"],
            "official_url": cfg["official_url"],
        })
        dump_json(data_out / "runs.json", {"items": store.recent_runs(30)})

        # Ekspor seluruh formasi aktif dalam format tabel ringkas {cols, rows}
        rows = store._all(
            "SELECT f.key, f.instansi, f.nama_event, f.jenis_pengadaan, f.jenis_formasi, "
            "f.jabatan_kode, f.nama_jabatan, f.lokasi, f.jumlah, f.group_pendidikan, "
            "f.nama_pendidikan, f.usia_min, f.usia_max, f.gaji_min, f.gaji_max, "
            "f.butuh_str, f.disabilitas, f.jobdesc, f.syarat_hash, "
            "r.ts first_ts, r.baseline first_baseline "
            "FROM formasi f LEFT JOIN runs r ON r.id=f.first_run WHERE f.active=1 "
            "ORDER BY f.jumlah DESC, f.nama_jabatan, f.key"
        )
        dump_json(data_out / "formasi.json", {
            "cols": FORMASI_FIELDS,
            "rows": [[r[c] for c in FORMASI_FIELDS] for r in rows],
        })

        # Ekspor persyaratan (dedup by hash)
        sy = {r["hash"]: json.loads(r["json"]) for r in store._all("SELECT hash, json FROM syarat")}
        dump_json(data_out / "syarat.json", sy)

        print(f"Situs statis dibangun di {out} ({len(rows)} formasi, {len(sy)} grup syarat).")
    finally:
        store.close()


def main():
    ap = argparse.ArgumentParser(description="Bangun versi statis GitHub Pages.")
    ap.add_argument("--out", default=str(ROOT / "docs"), help="folder output (bawaan ./docs)")
    ap.add_argument("--data", help="folder database SQLite")
    ap.add_argument("--fetch", action="store_true", help="ambil data terbaru dari BKN sebelum build")
    ap.add_argument("--source", help="override source_url")
    a = ap.parse_args()
    cfg = config.load()
    build(a.out, config.data_dir(a.data) / "pemantau.db", cfg, do_fetch=a.fetch, source=a.source)


if __name__ == "__main__":
    main()
