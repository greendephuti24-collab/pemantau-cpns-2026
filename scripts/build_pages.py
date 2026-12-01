"""Bangun situs statis untuk GitHub Pages dari API BKN, database lokal, atau nasional-2026.json."""

import argparse
import hashlib
import json
import re
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from pemantau import config
from pemantau.monitor import Monitor, fetch
from pemantau.store import Store, normalize_rows

FORMASI_FIELDS = [
    "key", "instansi", "nama_event", "jenis_pengadaan", "jenis_formasi", "jabatan_kode",
    "nama_jabatan", "lokasi", "jumlah", "group_pendidikan", "nama_pendidikan",
    "usia_min", "usia_max", "gaji_min", "gaji_max", "butuh_str", "disabilitas",
    "jobdesc", "syarat_hash", "first_ts", "first_baseline",
]


def dump_json(path, obj):
    path.write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def infer_jenjang(pend):
    """Tebak label group_pendidikan dari string nama_pendidikan saat sumber tidak menyertakannya."""
    if not pend:
        return None
    u = pend.upper()
    groups = []
    if re.search(r"\b(SLTA|SMA|SMK|MA|MADRASAH ALIYAH)\b", u):
        groups.append("SLTA | SLTA Kejuruan")
    if re.search(r"\bD-I\b", u):
        groups.append("Diploma I")
    if re.search(r"\bD-II\b", u):
        groups.append("Diploma II")
    if re.search(r"\b(D-III|DIPLOMA III|AKADEMI)\b", u):
        groups.append("Diploma III/Sarjana Muda")
    if re.search(r"\b(D-IV|DIPLOMA IV)\b", u):
        groups.append("Diploma IV")
    if re.search(r"\b(S-1|SARJANA)\b", u):
        groups.append("S-1/Sarjana")
    if re.search(r"\b(PROFESI|DOKTER|APOTEKER|NERS|BIDAN|PSIKOLOG|SPESIALIS|PPDS)\b", u):
        groups.append("Profesi")
    if re.search(r"\b(S-2|MAGISTER)\b", u):
        groups.append("S-2")
    if re.search(r"\b(S-3|DOKTOR)\b", u):
        groups.append("S-3")
    return " | ".join(groups) if groups else None


def load_nasional_fallback(path, existing_by_sig=None):
    """Konversi docs/pantau-formasi/nasional-2026.json menjadi daftar baris berformat BKN."""
    d = json.loads(Path(path).read_text(encoding="utf-8"))
    vals = d["values"]
    insts = vals["instansi"]
    jabs = vals["nama_jabatan"]
    pends = vals["nama_pendidikan"]
    loks = vals["lokasi_formasi"]
    jenises = vals["jenis_formasi"]
    existing_by_sig = existing_by_sig or {}

    out = []
    for idx, row in enumerate(d["rows"]):
        inst = insts[row[0]]
        jab = jabs[row[1]]
        pend = pends[row[2]] or None
        lok = loks[row[3]] or ""
        jenis = jenises[row[4]] or "UMUM"
        jumlah = int(row[5] or 0)
        # Cocokkan dengan detail lama (gaji, jobdesc, usia, persyaratan) jika ada
        sig = (inst, jab, jenis, pend or "", jumlah)
        prev = existing_by_sig.get(sig)
        out.append({
            "id": (prev["id"] if prev else None) or f"nas-{idx}",
            "event_id": (prev["event_id"] if prev else None) or "casn-nasional-2026",
            "nama_event": "Seleksi CASN Nasional 2026",
            "instansi": inst,
            "jenis_pengadaan": "CPNS",
            "jenis_formasi": jenis,
            "jabatan_kode": (prev["jabatan_kode"] if prev else None) or f"NAS-{idx}",
            "nama_jabatan": jab,
            "lokasi_formasi": lok,
            "jumlah": jumlah,
            "group_pendidikan": (prev["group_pendidikan"] if prev else None) or infer_jenjang(pend),
            "nama_pendidikan": pend,
            "periode": 1,
            "usia_min": prev["usia_min"] if prev else None,
            "usia_max": prev["usia_max"] if prev else None,
            "penghasilan_min": prev["gaji_min"] if prev else None,
            "penghasilan_max": prev["gaji_max"] if prev else None,
            "is_butuh_str": prev["butuh_str"] if prev else 0,
            "is_disabilitas": prev["disabilitas"] if prev else None,
            "jobdesc": prev["jobdesc"] if prev else None,
            "persyaratan": prev["persyaratan"] if prev else [],
        })
    raw_bytes = Path(path).read_bytes()
    return hashlib.sha256(raw_bytes).hexdigest(), out


def index_existing(store):
    """Indeks ringkas data CPNS lama di DB untuk melengkapi gaji/jobdesc/syarat saat fallback."""
    sy = {r["hash"]: json.loads(r["json"]) for r in store._all("SELECT hash, json FROM syarat")}
    by_sig = {}
    for r in store._all("SELECT * FROM formasi WHERE active=1 AND jenis_pengadaan='CPNS'"):
        sig = (r["instansi"], r["nama_jabatan"], r["jenis_formasi"], r["nama_pendidikan"] or "", r["jumlah"])
        if sig not in by_sig:
            r["persyaratan"] = sy.get(r["syarat_hash"], []) if r["syarat_hash"] else []
            by_sig[sig] = r
    return by_sig


def build(out_dir, db_path, cfg, do_fetch=False, source=None, use_nasional=False):
    if source:
        cfg["source_url"] = source
    store = Store(db_path)
    monitor = Monitor(store, cfg)
    nasional_path = ROOT / "docs" / "pantau-formasi" / "nasional-2026.json"
    try:
        fetched_live = False
        if do_fetch:
            try:
                body_hash, raw = fetch(cfg["source_url"], cfg.get("fetch_timeout_seconds", 180))
                cpns = [r for r in raw if r.get("jenis_pengadaan") == "CPNS"
                        or r.get("nama_event") == "Seleksi CASN Nasional 2026"]
                if cpns:
                    recs, sy = normalize_rows(cpns)
                    store.ingest(recs, sy, {"source": "bkn-live", "body_hash": body_hash})
                    fetched_live = True
                    print(f"Data live BKN berhasil diambil: {len(recs)} baris CPNS.")
            except Exception as e:
                print(f"Peringatan: gagal mengambil data live BKN ({e}); beralih ke fallback lokal.",
                      file=sys.stderr)

        if (use_nasional or (do_fetch and not fetched_live) or not store.last_ok_run()) and nasional_path.exists():
            existing = index_existing(store)
            body_hash, raw = load_nasional_fallback(nasional_path, existing)
            last = store.last_ok_run()
            if not last or last["body_hash"] != body_hash:
                recs, sy = normalize_rows(raw)
                store.ingest(recs, sy, {"source": "nasional-2026", "body_hash": body_hash})
                print(f"Data disinkronkan dari nasional-2026.json: {len(recs)} baris CPNS.")

        if not store.last_ok_run():
            raise RuntimeError("Tidak ada data formasi yang bisa dibangun.")

        out = Path(out_dir)
        data_out = out / "data"
        data_out.mkdir(parents=True, exist_ok=True)

        pantau_source = ROOT / "docs" / "pantau-formasi"
        pantau_output = out / pantau_source.name
        if pantau_source.exists() and pantau_output.resolve() != pantau_source.resolve():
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

        sm = store.summary()
        print(f"Situs statis dibangun di {out} ({sm['formasi']} formasi, {sm['jumlah']} posisi, {sm['instansi_count']} instansi).")
    finally:
        store.close()


def main():
    ap = argparse.ArgumentParser(description="Bangun versi statis GitHub Pages.")
    ap.add_argument("--out", default=str(ROOT / "docs"), help="folder output (bawaan ./docs)")
    ap.add_argument("--data", help="folder database SQLite")
    ap.add_argument("--fetch", action="store_true", help="ambil data terbaru dari BKN sebelum build")
    ap.add_argument("--nasional", action="store_true", help="sinkronkan dari docs/pantau-formasi/nasional-2026.json")
    ap.add_argument("--source", help="override source_url")
    a = ap.parse_args()
    cfg = config.load()
    build(a.out, config.data_dir(a.data) / "pemantau.db", cfg,
          do_fetch=a.fetch, source=a.source, use_nasional=a.nasional)


if __name__ == "__main__":
    main()
