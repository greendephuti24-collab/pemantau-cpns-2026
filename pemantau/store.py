"""Penyimpanan SQLite: snapshot formasi, riwayat pengecekan, perubahan, pantauan, dan notifikasi."""

import hashlib
import json
import sqlite3
import threading
from datetime import datetime, timedelta, timezone

SCHEMA = """
CREATE TABLE IF NOT EXISTS runs(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL, ok INTEGER NOT NULL, error TEXT,
  baseline INTEGER DEFAULT 0, unchanged INTEGER DEFAULT 0, source TEXT,
  total_rows INTEGER DEFAULT 0, total_jumlah INTEGER DEFAULT 0, instansi_count INTEGER DEFAULT 0,
  n_baru INTEGER DEFAULT 0, n_dihapus INTEGER DEFAULT 0, n_ubah INTEGER DEFAULT 0,
  ms INTEGER DEFAULT 0, body_hash TEXT);
CREATE TABLE IF NOT EXISTS formasi(
  key TEXT PRIMARY KEY, id TEXT, event_id TEXT, nama_event TEXT, instansi TEXT NOT NULL,
  jenis_pengadaan TEXT, jenis_formasi TEXT, jabatan_kode TEXT, nama_jabatan TEXT, lokasi TEXT,
  jumlah INTEGER DEFAULT 0, group_pendidikan TEXT, nama_pendidikan TEXT,
  usia_min INTEGER, usia_max INTEGER, gaji_min INTEGER, gaji_max INTEGER,
  butuh_str INTEGER DEFAULT 0, disabilitas INTEGER, jobdesc TEXT, syarat_hash TEXT,
  search TEXT, edu TEXT, first_run INTEGER, active INTEGER DEFAULT 1);
CREATE INDEX IF NOT EXISTS ix_f_active_instansi ON formasi(active, instansi);
CREATE INDEX IF NOT EXISTS ix_f_first_run ON formasi(first_run);
CREATE TABLE IF NOT EXISTS syarat(hash TEXT PRIMARY KEY, json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS changes(
  id INTEGER PRIMARY KEY AUTOINCREMENT, run_id INTEGER NOT NULL, type TEXT NOT NULL, key TEXT,
  instansi TEXT, nama_jabatan TEXT, lokasi TEXT, jenis_pengadaan TEXT,
  old_jumlah INTEGER, new_jumlah INTEGER);
CREATE INDEX IF NOT EXISTS ix_c_run ON changes(run_id, type, instansi);
CREATE TABLE IF NOT EXISTS watches(
  id INTEGER PRIMARY KEY AUTOINCREMENT, label TEXT NOT NULL, params TEXT NOT NULL, created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS alerts(
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, run_id INTEGER, kind TEXT NOT NULL,
  watch_id INTEGER, title TEXT NOT NULL, message TEXT, n INTEGER DEFAULT 0, jumlah INTEGER DEFAULT 0,
  params TEXT, seen INTEGER DEFAULT 0);
"""

FORMASI_COLS = [
    "key", "id", "event_id", "nama_event", "instansi", "jenis_pengadaan", "jenis_formasi",
    "jabatan_kode", "nama_jabatan", "lokasi", "jumlah", "group_pendidikan", "nama_pendidikan",
    "usia_min", "usia_max", "gaji_min", "gaji_max", "butuh_str", "disabilitas", "jobdesc",
    "syarat_hash", "search", "edu",
]
LIST_COLS = ", ".join(
    f"f.{c}" for c in (
        "key", "instansi", "nama_event", "jenis_pengadaan", "jenis_formasi", "nama_jabatan",
        "lokasi", "jumlah", "group_pendidikan", "nama_pendidikan", "gaji_min", "gaji_max",
        "usia_min", "usia_max", "butuh_str", "disabilitas", "first_run",
    )
)
FROM = "formasi f LEFT JOIN runs r ON r.id=f.first_run"
FILTER_KEYS = ("q", "instansi", "pengadaan", "jenis", "event", "lokasi", "jurusan", "jenjang", "baru")
NEW_HOURS = 48

# Singkatan jenjang yang sering diketik pengguna -> kata yang muncul di data BKN.
ALIAS = {
    "sma": ["slta"], "smk": ["slta"], "slta": ["slta"], "sma/smk": ["slta"],
    "d3": ["d-iii", "diploma iii"], "d-3": ["d-iii", "diploma iii"], "d-iii": ["d-iii", "diploma iii"],
    "diii": ["d-iii", "diploma iii"],
    "d4": ["d-iv", "diploma iv"], "d-4": ["d-iv", "diploma iv"], "d-iv": ["d-iv", "diploma iv"],
    "s1": ["s-1"], "s2": ["s-2"], "s3": ["s-3"],
}


def utcnow():
    return datetime.now(timezone.utc)


def iso(dt):
    return dt.strftime("%Y-%m-%dT%H:%M:%SZ")


def parse_iso(s):
    return datetime.strptime(s, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)


def like(s):
    return "%" + s.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"


def clean_params(p):
    """Ambil hanya kunci filter yang dikenal dan bernilai non-kosong."""
    out = {}
    for k in FILTER_KEYS:
        v = (p or {}).get(k)
        if v is not None and str(v).strip() != "":
            out[k] = str(v).strip()[:200]
    return out


def jurusan_clause(value):
    """`akuntansi|ekonomi` = ATAU antar frasa. Frasa dicocokkan utuh pada nama pendidikan/jenjang."""
    ors, args = [], []
    for alt in value.lower().replace("/", "|").split("|"):
        alt = alt.strip()
        if not alt:
            continue
        terms = ALIAS.get(alt, [alt])
        for t in terms:
            ors.append("f.edu LIKE ? ESCAPE '\\'")
            args.append(like(t))
    if not ors:
        return None, []
    return "(" + " OR ".join(ors) + ")", args


def build_where(p, run_id=None):
    w, a = ["f.active=1"], []
    for tok in p.get("q", "").lower().split():
        w.append("f.search LIKE ? ESCAPE '\\'")
        a.append(like(tok))
    for key, col in (("instansi", "instansi"), ("pengadaan", "jenis_pengadaan"),
                     ("jenis", "jenis_formasi"), ("event", "nama_event")):
        if p.get(key):
            w.append(f"f.{col}=?")
            a.append(p[key])
    if p.get("lokasi"):
        w.append("lower(f.lokasi) LIKE ? ESCAPE '\\'")
        a.append(like(p["lokasi"].lower()))
    if p.get("jenjang"):
        w.append("lower(f.group_pendidikan) LIKE ? ESCAPE '\\'")
        a.append(like(p["jenjang"].lower()))
    if p.get("jurusan"):
        clause, args = jurusan_clause(p["jurusan"])
        if clause:
            w.append(clause)
            a += args
    if p.get("baru"):
        try:
            days = max(1, min(int(p["baru"]), 365))
        except ValueError:
            days = 7
        w.append("r.baseline=0 AND r.ts>=?")
        a.append(iso(utcnow() - timedelta(days=days)))
    if run_id is not None:
        w.append("f.first_run=?")
        a.append(run_id)
    return " AND ".join(w), a


def normalize_rows(raw):
    """Ubah JSON BKN menjadi record datar + himpunan persyaratan (dedup berdasarkan hash)."""
    records, syarat, seen = [], {}, {}
    for r in sorted(raw, key=lambda x: str(x.get("id") or "")):
        nat = "|".join(str(r.get(k) or "") for k in (
            "instansi", "event_id", "jabatan_kode", "lokasi_formasi", "jenis_formasi",
            "nama_pendidikan", "periode"))
        n = seen.get(nat, 0)
        seen[nat] = n + 1
        key = hashlib.sha1(f"{nat}|{n}".encode()).hexdigest()
        reqs = [{"nama": (x.get("nama") or "").strip(), "mandatory": int(x.get("mandatory") or 0)}
                for x in (r.get("persyaratan") or [])]
        sh = None
        if reqs:
            blob = json.dumps(reqs, ensure_ascii=False, sort_keys=True)
            sh = hashlib.sha1(blob.encode()).hexdigest()[:16]
            syarat[sh] = blob
        jabatan = r.get("nama_jabatan") or ""
        instansi = r.get("instansi") or "(Tanpa instansi)"
        lokasi = r.get("lokasi_formasi") or ""
        pend = r.get("nama_pendidikan") or ""
        grp = r.get("group_pendidikan") or ""
        records.append({
            "key": key, "id": r.get("id"), "event_id": r.get("event_id"),
            "nama_event": r.get("nama_event"), "instansi": instansi,
            "jenis_pengadaan": r.get("jenis_pengadaan"), "jenis_formasi": r.get("jenis_formasi"),
            "jabatan_kode": r.get("jabatan_kode"), "nama_jabatan": jabatan, "lokasi": lokasi,
            "jumlah": int(r.get("jumlah") or 0), "group_pendidikan": grp or None,
            "nama_pendidikan": pend or None, "usia_min": r.get("usia_min"),
            "usia_max": r.get("usia_max"), "gaji_min": r.get("penghasilan_min"),
            "gaji_max": r.get("penghasilan_max"), "butuh_str": int(r.get("is_butuh_str") or 0),
            "disabilitas": r.get("is_disabilitas"), "jobdesc": r.get("jobdesc"),
            "syarat_hash": sh,
            "search": f"{jabatan} {instansi} {lokasi}".lower(),
            "edu": f"{pend} | {grp}".lower() if (pend or grp) else "",
        })
    return records, syarat


class Store:
    def __init__(self, path):
        self.lock = threading.RLock()
        self.db = sqlite3.connect(str(path), check_same_thread=False, isolation_level=None)
        self.db.row_factory = sqlite3.Row
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.execute("PRAGMA synchronous=NORMAL")
        self.db.executescript(SCHEMA)

    def close(self):
        with self.lock:
            self.db.close()

    # ---------- util ----------
    def _all(self, sql, args=()):
        with self.lock:
            return [dict(r) for r in self.db.execute(sql, args).fetchall()]

    def _one(self, sql, args=()):
        with self.lock:
            r = self.db.execute(sql, args).fetchone()
            return dict(r) if r else None

    # ---------- runs ----------
    def last_run(self):
        return self._one("SELECT * FROM runs ORDER BY id DESC LIMIT 1")

    def last_ok_run(self):
        return self._one("SELECT * FROM runs WHERE ok=1 ORDER BY id DESC LIMIT 1")

    def record_error(self, message, source="", ms=0):
        with self.lock:
            self.db.execute("INSERT INTO runs(ts,ok,error,source,ms) VALUES(?,0,?,?,?)",
                            (iso(utcnow()), message[:500], source, ms))

    def record_unchanged(self, last_ok, source="", ms=0):
        with self.lock:
            self.db.execute(
                "INSERT INTO runs(ts,ok,unchanged,source,total_rows,total_jumlah,instansi_count,ms,body_hash)"
                " VALUES(?,1,1,?,?,?,?,?,?)",
                (iso(utcnow()), source, last_ok["total_rows"], last_ok["total_jumlah"],
                 last_ok["instansi_count"], ms, last_ok["body_hash"]))

    def recent_runs(self, limit=40):
        return self._all(
            "SELECT * FROM runs WHERE baseline=1 OR ok=0 OR n_baru+n_dihapus+n_ubah>0 "
            "ORDER BY id DESC LIMIT ?", (limit,))

    def prune(self, days=14):
        cutoff = iso(utcnow() - timedelta(days=days))
        with self.lock:
            self.db.execute(
                "DELETE FROM runs WHERE ts<? AND baseline=0 AND (unchanged=1 OR ok=0 "
                "OR (ok=1 AND n_baru+n_dihapus+n_ubah=0))", (cutoff,))

    # ---------- ingest & diff ----------
    def ingest(self, records, syarat, meta):
        """Simpan snapshot baru dan catat selisihnya terhadap snapshot aktif sebelumnya."""
        if not records:
            raise ValueError("Data formasi kosong; snapshot tidak diperbarui.")
        with self.lock:
            db = self.db
            db.execute("BEGIN")
            try:
                baseline = db.execute("SELECT 1 FROM runs WHERE ok=1 LIMIT 1").fetchone() is None
                run_id = db.execute(
                    "INSERT INTO runs(ts,ok,baseline,source,body_hash) VALUES(?,1,?,?,?)",
                    (iso(utcnow()), int(baseline), meta.get("source"), meta.get("body_hash"))).lastrowid
                old = {r["key"]: r for r in db.execute(
                    "SELECT key,jumlah,active,instansi,nama_jabatan,lokasi,jenis_pengadaan FROM formasi")}
                old_inst = {r["instansi"] for r in old.values() if r["active"]}
                changes, seen = [], set()
                cols = ",".join(FORMASI_COLS)
                ph = ",".join("?" * len(FORMASI_COLS))
                sets = ",".join(f"{c}=?" for c in FORMASI_COLS[1:])
                for rec in records:
                    k = rec["key"]
                    seen.add(k)
                    vals = [rec[c] for c in FORMASI_COLS]
                    o = old.get(k)
                    ctx = (k, rec["instansi"], rec["nama_jabatan"], rec["lokasi"], rec["jenis_pengadaan"])
                    if o is None:
                        db.execute(f"INSERT INTO formasi({cols},first_run,active) VALUES({ph},?,1)",
                                   vals + [run_id])
                        changes.append(("baru", *ctx, None, rec["jumlah"]))
                    elif not o["active"]:
                        db.execute(f"UPDATE formasi SET {sets},first_run=?,active=1 WHERE key=?",
                                   vals[1:] + [run_id, k])
                        changes.append(("baru", *ctx, None, rec["jumlah"]))
                    else:
                        db.execute(f"UPDATE formasi SET {sets} WHERE key=?", vals[1:] + [k])
                        if o["jumlah"] != rec["jumlah"]:
                            changes.append(("jumlah", *ctx, o["jumlah"], rec["jumlah"]))
                for k, o in old.items():
                    if o["active"] and k not in seen:
                        db.execute("UPDATE formasi SET active=0 WHERE key=?", (k,))
                        changes.append(("dihapus", k, o["instansi"], o["nama_jabatan"], o["lokasi"],
                                        o["jenis_pengadaan"], o["jumlah"], None))
                for sh, blob in syarat.items():
                    db.execute("INSERT OR IGNORE INTO syarat(hash,json) VALUES(?,?)", (sh, blob))

                tot = {}
                for rec in records:
                    t = tot.setdefault(rec["instansi"], [0, 0])
                    t[0] += rec["jumlah"]
                    t[1] += 1
                inst_baru = [] if baseline else sorted(
                    ((n, t[0], t[1]) for n, t in tot.items() if n not in old_inst), key=lambda x: -x[1])
                inst_hilang = [] if baseline else sorted(old_inst - set(tot))
                if not baseline:
                    for n, j, _ in inst_baru:
                        changes.append(("instansi_baru", None, n, None, None, None, None, j))
                    for n in inst_hilang:
                        changes.append(("instansi_hilang", None, n, None, None, None, None, None))
                    db.executemany(
                        "INSERT INTO changes(run_id,type,key,instansi,nama_jabatan,lokasi,jenis_pengadaan,"
                        "old_jumlah,new_jumlah) VALUES(?,?,?,?,?,?,?,?,?)",
                        [(run_id,) + c for c in changes])
                n_baru = sum(1 for c in changes if c[0] == "baru")
                n_del = sum(1 for c in changes if c[0] == "dihapus")
                n_ubah = sum(1 for c in changes if c[0] == "jumlah")
                total_j = sum(r["jumlah"] for r in records)
                db.execute(
                    "UPDATE runs SET total_rows=?,total_jumlah=?,instansi_count=?,n_baru=?,n_dihapus=?,"
                    "n_ubah=?,ms=? WHERE id=?",
                    (len(records), total_j, len(tot), 0 if baseline else n_baru, 0 if baseline else n_del,
                     0 if baseline else n_ubah, meta.get("ms", 0), run_id))
                db.execute("COMMIT")
            except Exception:
                db.execute("ROLLBACK")
                raise
        return {
            "run_id": run_id, "baseline": baseline, "total_rows": len(records), "total_jumlah": total_j,
            "instansi_count": len(tot), "n_baru": 0 if baseline else n_baru,
            "n_dihapus": 0 if baseline else n_del, "n_ubah": 0 if baseline else n_ubah,
            "instansi_baru": inst_baru, "instansi_hilang": inst_hilang,
        }

    # ---------- query formasi ----------
    def count_matching(self, params, run_id=None):
        where, args = build_where(params, run_id)
        r = self._one(f"SELECT COUNT(*) n, COALESCE(SUM(f.jumlah),0) j FROM {FROM} WHERE {where}", args)
        return r["n"], r["j"]

    def list_formasi(self, params, sort="jumlah", page=1, size=25):
        where, args = build_where(params)
        order = {
            "jumlah": "f.jumlah DESC, f.nama_jabatan",
            "instansi": "f.instansi, f.nama_jabatan",
            "jabatan": "f.nama_jabatan, f.instansi",
            "gaji": "COALESCE(f.gaji_max,0) DESC, f.jumlah DESC",
            "baru": "f.first_run DESC, f.jumlah DESC",
        }.get(sort, "f.jumlah DESC, f.nama_jabatan")
        size = max(1, min(int(size), 100))
        page = max(1, int(page))
        n, j = self.count_matching(params)
        rows = self._all(
            f"SELECT {LIST_COLS}, r.ts first_ts, r.baseline first_baseline FROM {FROM} "
            f"WHERE {where} ORDER BY {order}, f.key LIMIT ? OFFSET ?", args + [size, (page - 1) * size])
        cutoff = iso(utcnow() - timedelta(hours=NEW_HOURS))
        for r in rows:
            r["is_new"] = bool(r["first_ts"] and not r["first_baseline"] and r["first_ts"] >= cutoff)
        return {"total": n, "jumlah": j, "page": page, "size": size, "items": rows}

    def get_formasi(self, key):
        row = self._one(
            "SELECT f.*, r.ts first_ts, r.baseline first_baseline FROM formasi f "
            "LEFT JOIN runs r ON r.id=f.first_run WHERE f.key=?", (key,))
        if not row:
            return None
        for c in ("search", "edu"):
            row.pop(c, None)
        s = self._one("SELECT json FROM syarat WHERE hash=?", (row["syarat_hash"],)) if row["syarat_hash"] else None
        row["persyaratan"] = json.loads(s["json"]) if s else []
        return row

    def summary(self):
        t = self._one("SELECT COUNT(*) n, COALESCE(SUM(jumlah),0) j, COUNT(DISTINCT instansi) i "
                      "FROM formasi WHERE active=1")
        per = {}
        for r in self._all("SELECT instansi, jenis_pengadaan p, COUNT(*) n, SUM(jumlah) j FROM formasi "
                           "WHERE active=1 GROUP BY instansi, jenis_pengadaan"):
            d = per.setdefault(r["instansi"], {"instansi": r["instansi"], "formasi": 0, "jumlah": 0, "pengadaan": {}})
            d["formasi"] += r["n"]
            d["jumlah"] += r["j"]
            d["pengadaan"][r["p"] or "-"] = r["j"]
        for r in self._all("SELECT f.instansi, MIN(f.first_run) fr FROM formasi f WHERE f.active=1 GROUP BY f.instansi"):
            run = self._one("SELECT ts, baseline FROM runs WHERE id=?", (r["fr"],))
            per[r["instansi"]]["first_seen"] = run["ts"] if run else None
            per[r["instansi"]]["is_new"] = bool(
                run and not run["baseline"] and run["ts"] >= iso(utcnow() - timedelta(hours=NEW_HOURS)))
        by_p = self._all("SELECT jenis_pengadaan name, COUNT(*) n, SUM(jumlah) j FROM formasi "
                         "WHERE active=1 GROUP BY jenis_pengadaan ORDER BY j DESC")
        return {"formasi": t["n"], "jumlah": t["j"], "instansi_count": t["i"],
                "pengadaan": by_p, "instansi": sorted(per.values(), key=lambda x: -x["jumlah"])}

    def facets(self):
        def grp(col):
            return self._all(f"SELECT {col} name, COUNT(*) n, SUM(jumlah) j FROM formasi WHERE active=1 "
                             f"AND {col} IS NOT NULL GROUP BY {col} ORDER BY j DESC")
        jenjang = {}
        for r in self._all("SELECT group_pendidikan g, COUNT(*) n FROM formasi WHERE active=1 "
                           "AND group_pendidikan IS NOT NULL GROUP BY group_pendidikan"):
            for part in r["g"].split("|"):
                part = part.strip()
                if part:
                    jenjang[part] = jenjang.get(part, 0) + r["n"]
        jurusan = {}
        for r in self._all("SELECT nama_pendidikan p, COUNT(*) n FROM formasi WHERE active=1 "
                           "AND nama_pendidikan IS NOT NULL GROUP BY nama_pendidikan"):
            for part in r["p"].split("|"):
                part = part.strip()
                if part:
                    jurusan[part] = jurusan.get(part, 0) + r["n"]
        return {
            "instansi": sorted(grp("instansi"), key=lambda x: x["name"]),
            "pengadaan": grp("jenis_pengadaan"), "jenis": grp("jenis_formasi"), "event": grp("nama_event"),
            "jabatan": sorted(grp("nama_jabatan"), key=lambda x: x["name"]),
            "jurusan": [{"name": k, "n": v} for k, v in sorted(jurusan.items())],
            "lokasi": sorted(grp("lokasi"), key=lambda x: x["name"]),
            "jenjang": [{"name": k, "n": v} for k, v in sorted(jenjang.items(), key=lambda x: -x[1])],
        }

    def jurusan_summary(self, params):
        where, args = build_where(params)
        tot = self._one(f"SELECT COUNT(*) n, COALESCE(SUM(f.jumlah),0) j, COUNT(DISTINCT f.instansi) i "
                        f"FROM {FROM} WHERE {where}", args)
        by_i = self._all(f"SELECT f.instansi, COUNT(*) n, SUM(f.jumlah) j FROM {FROM} WHERE {where} "
                         f"GROUP BY f.instansi ORDER BY j DESC", args)
        top = self._all(f"SELECT f.nama_jabatan, COUNT(*) n, SUM(f.jumlah) j FROM {FROM} WHERE {where} "
                        f"GROUP BY f.nama_jabatan ORDER BY j DESC LIMIT 8", args)
        by_p = self._all(f"SELECT f.jenis_pengadaan name, SUM(f.jumlah) j FROM {FROM} WHERE {where} "
                         f"GROUP BY f.jenis_pengadaan ORDER BY j DESC", args)
        return {"formasi": tot["n"], "jumlah": tot["j"], "instansi_count": tot["i"],
                "instansi": by_i, "jabatan": top, "pengadaan": by_p}

    # ---------- perubahan ----------
    def run_changes(self, run_id, type_=None, instansi=None, limit=30, offset=0):
        groups = self._all(
            "SELECT type, instansi, COUNT(*) n, COALESCE(SUM(new_jumlah),0) new_j, "
            "COALESCE(SUM(old_jumlah),0) old_j FROM changes WHERE run_id=? "
            "GROUP BY type, instansi ORDER BY type, n DESC", (run_id,))
        where, args = ["run_id=?"], [run_id]
        if type_:
            where.append("type=?")
            args.append(type_)
        if instansi:
            where.append("instansi=?")
            args.append(instansi)
        items = self._all(
            f"SELECT type,key,instansi,nama_jabatan,lokasi,jenis_pengadaan,old_jumlah,new_jumlah "
            f"FROM changes WHERE {' AND '.join(where)} AND type NOT LIKE 'instansi_%' "
            f"ORDER BY id LIMIT ? OFFSET ?", args + [max(1, min(int(limit), 200)), max(0, int(offset))])
        return {"run": self._one("SELECT * FROM runs WHERE id=?", (run_id,)), "groups": groups, "items": items}

    # ---------- pantauan & notifikasi ----------
    def list_watches_raw(self):
        out = self._all("SELECT * FROM watches ORDER BY id")
        for w in out:
            w["params"] = json.loads(w["params"])
        return out

    def list_watches(self):
        out = self._all("SELECT * FROM watches ORDER BY id DESC")
        for w in out:
            w["params"] = json.loads(w["params"])
            w["total"], w["jumlah"] = self.count_matching(w["params"])
            w["baru"], _ = self.count_matching({**w["params"], "baru": "7"})
        return out

    def add_watch(self, label, params):
        params = clean_params(params)
        params.pop("baru", None)
        if not params:
            raise ValueError("Isi minimal satu filter untuk dipantau.")
        label = (label or "").strip()[:80] or " · ".join(params.values())[:80]
        with self.lock:
            wid = self.db.execute("INSERT INTO watches(label,params,created) VALUES(?,?,?)",
                                  (label, json.dumps(params, ensure_ascii=False), iso(utcnow()))).lastrowid
        return wid

    def delete_watch(self, wid):
        with self.lock:
            return self.db.execute("DELETE FROM watches WHERE id=?", (wid,)).rowcount > 0

    def add_alert(self, run_id, kind, title, message, n=0, jumlah=0, params=None, watch_id=None):
        with self.lock:
            self.db.execute(
                "INSERT INTO alerts(ts,run_id,kind,watch_id,title,message,n,jumlah,params) VALUES(?,?,?,?,?,?,?,?,?)",
                (iso(utcnow()), run_id, kind, watch_id, title, message, n, jumlah,
                 json.dumps(params, ensure_ascii=False) if params else None))

    def list_alerts(self, limit=50):
        out = self._all("SELECT * FROM alerts ORDER BY id DESC LIMIT ?", (limit,))
        for a in out:
            a["params"] = json.loads(a["params"]) if a["params"] else None
        return out

    def unseen_alerts(self):
        return self._one("SELECT COUNT(*) n, COALESCE(MAX(id),0) last_id FROM alerts WHERE seen=0")

    def latest_alert(self):
        return self._one("SELECT id,title,message FROM alerts ORDER BY id DESC LIMIT 1")

    def mark_alerts_seen(self):
        with self.lock:
            self.db.execute("UPDATE alerts SET seen=1 WHERE seen=0")
