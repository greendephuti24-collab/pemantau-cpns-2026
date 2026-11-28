"""Titik masuk: `python -m pemantau [--port 8080] [--once]`."""

import argparse
import sys

from . import config
from .monitor import Monitor
from .server import serve
from .store import Store


def main(argv=None):
    ap = argparse.ArgumentParser(prog="pemantau", description="Pemantau formasi CPNS dari SSCASN BKN.")
    ap.add_argument("--host", default="127.0.0.1", help="alamat bind (bawaan 127.0.0.1)")
    ap.add_argument("--port", type=int, default=8080)
    ap.add_argument("--config", help="path config.json")
    ap.add_argument("--data", help="folder data (bawaan ./data atau $PEMANTAU_DATA)")
    ap.add_argument("--interval", type=int, help="interval pengecekan (menit, minimal 5)")
    ap.add_argument("--source", help="override source_url (mis. file:///path/spf.json untuk uji offline)")
    ap.add_argument("--once", action="store_true", help="cek sekali lalu keluar (cocok untuk cron/agy-daemon)")
    ap.add_argument("--no-monitor", action="store_true", help="hanya tampilkan data, tanpa pengecekan berkala")
    ap.add_argument("-v", "--verbose", action="store_true")
    a = ap.parse_args(argv)

    cfg = config.load(a.config)
    if a.interval:
        cfg["interval_minutes"] = max(5, a.interval)
    if a.source:
        cfg["source_url"] = a.source
    cfg["verbose"] = a.verbose

    store = Store(config.data_dir(a.data) / "pemantau.db")
    monitor = Monitor(store, cfg)

    if a.once:
        res = monitor.run_once("cli")
        if not res.get("ok"):
            print("Gagal:", res.get("error") or "sedang berjalan", file=sys.stderr)
            return 1
        if res.get("unchanged"):
            print("Tidak ada perubahan.")
        elif res.get("baseline"):
            print(f"Snapshot awal: {res['total_rows']} baris, {res['total_jumlah']} formasi, "
                  f"{res['instansi_count']} instansi.")
        else:
            print(f"+{res['n_baru']} baru, -{res['n_dihapus']} dihapus, ~{res['n_ubah']} jumlah berubah; "
                  f"instansi baru: {[n for n, _, _ in res['instansi_baru']] or '-'}")
        return 0

    httpd = serve(store, monitor, cfg, a.host, a.port)
    if not a.no_monitor:
        monitor.start()
    print(f"Pemantau CPNS berjalan di http://{a.host}:{a.port}  (cek tiap {cfg['interval_minutes']} menit)")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        monitor.stop()
        httpd.server_close()
        store.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
