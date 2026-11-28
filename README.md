# Pemantau Formasi CPNS (SSCASN BKN)

Aplikasi web lokal + pemantau otomatis berbasis Python (tanpa dependensi eksternal / stdlib + SQLite) untuk mencari, memantau perubahan, dan menerima notifikasi formasi CASN/CPNS dari endpoint resmi portal [SSCASN BKN](https://sscasn.bkn.go.id/daftar-formasi/).

## Fitur Utama

- **Dashboard Ringkas (Formasi & Instansi)**: Total formasi nasional, progres instansi yang sudah mengumumkan angka, hitung mundur pendaftaran & SKD, pencarian cepat berdasarkan jurusan (termasuk *chip* jurusan populer dan alias seperti `SMA/SMK` -> `SLTA`, `D3` -> `D-III`, `S1` -> `S-1`), serta daftar seluruh instansi.
- **Daftar Formasi Lengkap**: Filter gabungan berdasarkan kata kunci, jurusan (mendukung operator `|` untuk ATAU, mis. `akuntansi|ekonomi`), lokasi, instansi, jenis pengadaan (`CPNS`, `PPPK Guru`, `PPPK Teknis`), jenis formasi, jenjang pendidikan, dan filter formasi yang baru muncul dalam 7 hari terakhir. Klik baris mana pun untuk membuka panel detail (uraian tugas, kisaran penghasilan, syarat usia, kualifikasi pendidikan, dan dokumen persyaratan).
- **Pemantau Perubahan Otomatis & Riwayat**: Mengecek endpoint `https://api-rekrutmen.bkn.go.id/portal/api/spf` secara berkala (bawaan tiap 30 menit), menyimpan snapshot di SQLite (`data/pemantau.db`), dan mencatat setiap penambahan formasi baru, penghapusan, perubahan kuota, maupun instansi baru.
- **Pantauan Kustom & Notifikasi**: Simpan filter favorit (mis. jurusan + lokasi + instansi) agar mendapat notifikasi di aplikasi, notifikasi browser, status bar Android (`agy-notify`), maupun webhook opsional saat formasi baru yang cocok muncul.
- **Jadwal Seleksi**: Linimasa tahapan pendaftaran dan SKD yang dapat disesuaikan di `config.json`.

## Struktur Proyek

```text
pemantau-cpns/
├── config.json              # Konfigurasi interval, target instansi, notifikasi, dan jadwal
├── pemantau/
│   ├── __main__.py          # CLI: jalankan server web atau mode --once
│   ├── config.py            # Pembaca konfigurasi dan direktori data
│   ├── store.py             # Penyimpanan SQLite, normalisasi, diff, filter, pantauan, alert
│   ├── monitor.py           # Pengambil data BKN, scheduler berkala, dan pengirim notifikasi
│   └── server.py            # Server HTTP stdlib (REST API JSON + file statis web/)
├── web/
│   ├── index.html           # Halaman utama SPA
│   ├── app.css              # Gaya antarmuka responsif (desktop & mobile)
│   └── app.js               # Logika antarmuka tanpa dependensi eksternal
├── tests/
│   ├── test_pemantau.py     # Unit test store, filter, diff, monitor, alert
│   └── test_server.py       # Integration test endpoint HTTP & keamanan
└── data/
    └── pemantau.db          # Basis data SQLite (dibuat otomatis saat dijalankan)
```

## Cara Menjalankan

### 1. Menjalankan Server Web + Pemantau Berkala

```bash
python -m pemantau --host 127.0.0.1 --port 8080
```

Lalu buka `http://127.0.0.1:8080` di browser.

Opsi CLI yang tersedia:
- `--host` (bawaan `127.0.0.1`) dan `--port` (bawaan `8080`)
- `--interval <menit>` — ubah interval pengecekan otomatis (minimal 5 menit)
- `--config <path>` — path `config.json` kustom
- `--data <dir>` — folder penyimpanan `pemantau.db` (atau set `PEMANTAU_DATA`)
- `--no-monitor` — jalankan antarmuka web saja tanpa pengecekan berkala di latar belakang
- `--once` — lakukan satu kali pengecekan, simpan perubahan, kirim notifikasi bila ada, lalu keluar

### 2. Mode Sekali Jalan dengan `agy-daemon` (Opsional)

Jika ingin pemantauan tetap berjalan di latar belakang meskipun server web dimatikan:

```bash
agy-daemon task add --name "Pantau CPNS" --interval 30m \
  --command "cd /data/user/0/com.agy/files/.gemini/antigravity-app/scratch/pemantau-cpns && python -m pemantau --once"
```

Notifikasi otomatis dikirim lewat `agy-notify` saat ada instansi baru atau formasi baru yang cocok dengan daftar **Pantauanku**.

## Konfigurasi (`config.json`)

| Kunci | Bawaan | Keterangan |
|---|---|---|
| `interval_minutes` | `30` | Jeda pengecekan otomatis dalam menit (minimal `5`) |
| `target_instansi` | `24` | Target jumlah instansi pusat pada kartu progres |
| `notify_command` | `true` | Kirim notifikasi status bar lewat `agy-notify` jika tersedia |
| `webhook_url` | `""` | URL webhook opsional (menerima POST JSON `{title, message}`) |
| `jadwal` | Daftar tahap | Tanggal mulai & selesai Pendaftaran SSCASN dan SKD |

## Publikasi ke GitHub Pages (Akses Publik Gratis)

Proyek ini sudah dilengkapi generator situs statis (`scripts/build_pages.py`) dan workflow GitHub Actions (`.github/workflows/pages.yml`) agar aplikasi dapat diakses semua orang secara gratis di `https://<username>.github.io/<nama-repo>/` dan diperbarui otomatis tiap jam dari SSCASN BKN:

1. Buat repositori publik baru di GitHub, lalu unggah proyek ini ke branch `main`.
2. Buka **Settings → Pages** pada repositori GitHub Anda.
3. Pada bagian **Build and deployment → Source**, pilih **GitHub Actions** (atau **Deploy from a branch** → `main` / `/docs`).
4. Setelah workflow selesai berjalan, aplikasi langsung dapat dibuka publik.

## Pengujian

```bash
python -m unittest discover -s tests -t . -v
```
