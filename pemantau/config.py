"""Konfigurasi aplikasi: nilai bawaan + override dari config.json."""

import json
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

DEFAULTS = {
    # Endpoint JSON yang dipakai halaman resmi https://sscasn.bkn.go.id/daftar-formasi/
    "source_url": "https://api-rekrutmen.bkn.go.id/portal/api/spf",
    "official_url": "https://sscasn.bkn.go.id/daftar-formasi/",
    # Seberapa sering data dicek (menit). Minimal 5 agar tidak membebani server BKN.
    "interval_minutes": 30,
    "fetch_timeout_seconds": 180,
    # Jumlah instansi pusat yang ditargetkan membuka formasi (untuk kartu "Sudah umumkan angka").
    "target_instansi": 24,
    # Kirim notifikasi lewat `agy-notify` bila tersedia di PATH.
    "notify_command": True,
    # Opsional: URL webhook (http/https) yang menerima POST JSON {title, message}.
    "webhook_url": "",
    "jadwal": [
        {
            "id": "pendaftaran",
            "judul": "Pendaftaran SSCASN",
            "mulai": "2026-11-27",
            "selesai": "2026-12-21",
            "catatan": "Buat akun, lengkapi data, pilih formasi, dan unggah dokumen.",
        },
        {
            "id": "skd",
            "judul": "Seleksi Kompetensi Dasar (SKD)",
            "mulai": "2027-02-02",
            "selesai": "2027-02-21",
            "catatan": "Pelaksanaan tes SKD di lokasi yang dipilih pelamar.",
        },
    ],
}


def load(path=None):
    """Baca konfigurasi. File yang tidak ada diabaikan; kunci yang kosong memakai default."""
    cfg = json.loads(json.dumps(DEFAULTS))
    path = Path(path) if path else ROOT / "config.json"
    if path.exists():
        with open(path, encoding="utf-8") as f:
            cfg.update(json.load(f))
    cfg["interval_minutes"] = max(5, int(cfg["interval_minutes"]))
    return cfg


def data_dir(override=None):
    p = Path(override or os.environ.get("PEMANTAU_DATA") or ROOT / "data")
    p.mkdir(parents=True, exist_ok=True)
    return p
