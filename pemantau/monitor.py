"""Pengambilan data BKN, penjadwalan pengecekan berkala, dan pengiriman notifikasi."""

import gzip
import hashlib
import json
import shutil
import subprocess
import threading
import time
import urllib.request
from datetime import timedelta

from .store import iso, normalize_rows, parse_iso, utcnow

UA = "Mozilla/5.0 (compatible; PemantauCPNS/1.0)"


def fetch(url, timeout=180):
    """Unduh JSON formasi. Mengembalikan (sha256 isi mentah, daftar baris)."""
    req = urllib.request.Request(url, headers={
        "User-Agent": UA, "Accept": "application/json", "Accept-Encoding": "gzip"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        body = resp.read()
        if resp.headers.get("Content-Encoding") == "gzip":
            body = gzip.decompress(body)
    data = json.loads(body)
    if not isinstance(data, dict) or data.get("error") is not False or not isinstance(data.get("data"), list):
        msg = data.get("message") if isinstance(data, dict) else None
        raise ValueError(f"Respons BKN tidak valid: {msg or 'format tidak dikenali'}")
    return hashlib.sha256(body).hexdigest(), data["data"]


def send_notification(cfg, title, message):
    """Kirim lewat agy-notify (bila ada) dan/atau webhook. Kegagalan tidak boleh menghentikan monitor."""
    if cfg.get("notify_command", True) and shutil.which("agy-notify"):
        try:
            subprocess.run(["agy-notify", "post", "-t", title, "-m", message, "--tag", "pemantau-cpns"],
                           timeout=20, capture_output=True)
        except Exception:
            pass
    url = cfg.get("webhook_url") or ""
    if url.startswith(("http://", "https://")):
        try:
            req = urllib.request.Request(
                url, data=json.dumps({"title": title, "message": message}).encode(),
                headers={"Content-Type": "application/json", "User-Agent": UA})
            urllib.request.urlopen(req, timeout=15).read()
        except Exception:
            pass


def rupiah_n(n):
    return f"{n:,}".replace(",", ".")


class Monitor:
    def __init__(self, store, cfg):
        self.store, self.cfg = store, cfg
        self.interval = cfg["interval_minutes"]
        self.running = False
        self.next_check = None
        self._run_lock = threading.Lock()
        self._stop = threading.Event()
        self._wake = threading.Event()
        self._thread = None

    # ----- satu siklus -----
    def run_once(self, source="jadwal"):
        if not self._run_lock.acquire(blocking=False):
            return {"busy": True}
        self.running = True
        t0 = time.time()
        try:
            body_hash, raw = fetch(self.cfg["source_url"], self.cfg.get("fetch_timeout_seconds", 180))
            last = self.store.last_ok_run()
            ms = int((time.time() - t0) * 1000)
            if last and last["body_hash"] == body_hash:
                self.store.record_unchanged(last, source, ms)
                return {"ok": True, "unchanged": True}
            records, syarat = normalize_rows(raw)
            res = self.store.ingest(records, syarat, {
                "source": source, "body_hash": body_hash, "ms": int((time.time() - t0) * 1000)})
            self._after_run(res)
            self.store.prune()
            return {"ok": True, **res}
        except Exception as e:
            self.store.record_error(f"{type(e).__name__}: {e}", source, int((time.time() - t0) * 1000))
            return {"ok": False, "error": str(e)}
        finally:
            self.running = False
            self._run_lock.release()

    def _after_run(self, res):
        if res["baseline"]:
            return
        lines = []
        for name, jumlah, rows in res["instansi_baru"]:
            title = f"Instansi baru: {name}"
            msg = f"{rupiah_n(jumlah)} formasi ({rows} baris) kini terbuka di SSCASN."
            self.store.add_alert(res["run_id"], "instansi", title, msg, rows, jumlah,
                                 {"instansi": name})
            lines.append(f"{name}: {rupiah_n(jumlah)} formasi")
        for w in self.store.list_watches_raw():
            n, j = self.store.count_matching(w["params"], res["run_id"])
            if n:
                title = f"Pantauan \"{w['label']}\": {n} formasi baru"
                msg = f"{rupiah_n(j)} posisi baru cocok dengan pantauanmu."
                self.store.add_alert(res["run_id"], "watch", title, msg, n, j, w["params"], w["id"])
                lines.append(f"{w['label']}: +{n} formasi")
        if lines:
            send_notification(self.cfg, "Pemantau CPNS: ada pembaruan", "; ".join(lines)[:300])

    # ----- penjadwalan -----
    def trigger(self):
        """Jalankan pengecekan manual di thread terpisah. False jika sedang berjalan."""
        if self.running:
            return False

        def job():
            self.run_once("manual")
            self._wake.set()

        threading.Thread(target=job, daemon=True).start()
        return True

    def _seconds_until_due(self):
        last = self.store.last_run()
        if not last:
            return 0
        wait = self.interval * 60 if last["ok"] else min(self.interval * 60, 300)
        elapsed = (utcnow() - parse_iso(last["ts"])).total_seconds()
        return max(0, wait - elapsed)

    def _loop(self):
        while not self._stop.is_set():
            wait = self._seconds_until_due()
            self.next_check = iso(utcnow() + timedelta(seconds=wait))
            woke = self._wake.wait(wait)
            self._wake.clear()
            if self._stop.is_set():
                break
            if woke:
                continue
            self.run_once("jadwal")

    def start(self):
        self._thread = threading.Thread(target=self._loop, daemon=True, name="monitor")
        self._thread.start()

    def stop(self):
        self._stop.set()
        self._wake.set()

    def status(self):
        un = self.store.unseen_alerts()
        return {
            "running": self.running,
            "interval_minutes": self.interval,
            "next_check": self.next_check,
            "last_run": self.store.last_run(),
            "last_ok": self.store.last_ok_run(),
            "unseen_alerts": un["n"],
            "latest_alert": self.store.latest_alert(),
        }
