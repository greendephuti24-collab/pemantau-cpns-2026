'use strict';
/* Pemantau Formasi CPNS — antarmuka web (tanpa dependensi). Semua teks dari API ditulis lewat
   textContent / DOM API, tidak pernah lewat innerHTML. */

const $ = (s, r = document) => r.querySelector(s);

function el(tag, props, ...kids) {
  const n = document.createElement(tag);
  let value;
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'value') value = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(Infinity)) {
    if (c == null || c === false) continue;
    n.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  if (value !== undefined) n.value = value;
  return n;
}

/* ---------- mode ganda: server lokal (/api) atau statis (GitHub Pages ./data/*.json) ---------- */
let staticMode = null;
const ST = { formasi: null, byKey: null, syarat: null, loading: null };
const ALIAS = {
  sma: ['slta'], smk: ['slta'], slta: ['slta'], 'sma/smk': ['slta'],
  d3: ['d-iii', 'diploma iii'], 'd-3': ['d-iii', 'diploma iii'], 'd-iii': ['d-iii', 'diploma iii'], diii: ['d-iii', 'diploma iii'],
  d4: ['d-iv', 'diploma iv'], 'd-4': ['d-iv', 'diploma iv'], 'd-iv': ['d-iv', 'diploma iv'],
  s1: ['s-1'], s2: ['s-2'], s3: ['s-3'],
};

async function detectMode() {
  if (staticMode !== null) return staticMode;
  try {
    const r = await fetch('/api/status', { cache: 'no-store' });
    const ct = r.headers.get('content-type') || '';
    staticMode = !(r.ok && ct.includes('application/json'));
  } catch (_) { staticMode = true; }
  return staticMode;
}

async function loadStaticFormasi() {
  if (ST.formasi) return ST.formasi;
  if (!ST.loading) {
    ST.loading = Promise.all([
      fetch('./data/formasi.json').then(r => r.json()),
      fetch('./data/syarat.json').then(r => r.json()),
    ]).then(([f, sy]) => {
      const cols = f.cols, byKey = new Map();
      const cutoff = new Date(Date.now() - 48 * 3600e3).toISOString().slice(0, 19) + 'Z';
      ST.formasi = f.rows.map(row => {
        const o = {};
        for (let i = 0; i < cols.length; i++) o[cols[i]] = row[i];
        o._s = `${o.nama_jabatan || ''} ${o.instansi || ''} ${o.lokasi || ''}`.toLowerCase();
        o._e = `${o.nama_pendidikan || ''} | ${o.group_pendidikan || ''}`.toLowerCase();
        o._l = (o.lokasi || '').toLowerCase();
        o._g = (o.group_pendidikan || '').toLowerCase();
        o.is_new = Boolean(o.first_ts && !o.first_baseline && o.first_ts >= cutoff);
        byKey.set(o.key, o);
        return o;
      });
      ST.byKey = byKey;
      ST.syarat = sy;
      return ST.formasi;
    }).catch(err => {
      ST.loading = null;
      throw err;
    });
  }
  return ST.loading;
}

function matchStatic(rows, p) {
  const toks = (p.q || '').toLowerCase().trim().split(/\s+/).filter(Boolean);
  const lok = (p.lokasi || '').toLowerCase().trim();
  const jen = (p.jenjang || '').toLowerCase().trim();
  const jurAlts = (p.jurusan || '').toLowerCase().replace(/\//g, '|').split('|').map(s => s.trim()).filter(Boolean)
    .flatMap(a => ALIAS[a] || [a]);
  let cutoff = null;
  if (p.baru) {
    const days = Math.max(1, Math.min(parseInt(p.baru, 10) || 7, 365));
    cutoff = new Date(Date.now() - days * 86400e3).toISOString().slice(0, 19) + 'Z';
  }
  return rows.filter(r => {
    if (p.instansi && r.instansi !== p.instansi) return false;
    if (p.pengadaan && r.jenis_pengadaan !== p.pengadaan) return false;
    if (p.jenis && r.jenis_formasi !== p.jenis) return false;
    if (p.event && r.nama_event !== p.event) return false;
    if (lok && !r._l.includes(lok)) return false;
    if (jen && !r._g.includes(jen)) return false;
    if (cutoff && (!r.first_ts || r.first_baseline || r.first_ts < cutoff)) return false;
    for (const t of toks) if (!r._s.includes(t)) return false;
    if (jurAlts.length && !jurAlts.some(t => r._e.includes(t))) return false;
    return true;
  });
}

const readWatches = () => { try { return JSON.parse(localStorage.getItem('cpns_watches') || '[]'); } catch { return []; } };
const saveWatches = list => localStorage.setItem('cpns_watches', JSON.stringify(list));

async function staticApi(path, opt = {}) {
  const [p, qstr = ''] = path.split('?');
  const q = Object.fromEntries(new URLSearchParams(qstr));
  const method = opt.method || 'GET';
  if (method === 'GET') {
    if (p === '/status' || p === '/summary' || p === '/facets' || p === '/jadwal' || p === '/runs') {
      const r = await fetch(`./data${p}.json`, { cache: 'no-cache' });
      if (!r.ok) throw new Error('Data statis tidak ditemukan.');
      return r.json();
    }
    if (p === '/formasi') {
      const all = await loadStaticFormasi();
      const m = matchStatic(all, q);
      const sort = q.sort || 'jumlah';
      const sorted = [...m].sort((a, b) => {
        if (sort === 'instansi') return (a.instansi || '').localeCompare(b.instansi || '') || (a.nama_jabatan || '').localeCompare(b.nama_jabatan || '');
        if (sort === 'jabatan') return (a.nama_jabatan || '').localeCompare(b.nama_jabatan || '');
        if (sort === 'gaji') return (b.gaji_max || 0) - (a.gaji_max || 0) || b.jumlah - a.jumlah;
        if (sort === 'baru') return (b.first_ts || '').localeCompare(a.first_ts || '') || b.jumlah - a.jumlah;
        return b.jumlah - a.jumlah || (a.nama_jabatan || '').localeCompare(b.nama_jabatan || '');
      });
      const size = Math.max(1, Math.min(parseInt(q.size, 10) || 25, 100));
      const page = Math.max(1, parseInt(q.page, 10) || 1);
      return { total: m.length, jumlah: m.reduce((s, x) => s + x.jumlah, 0), page, size, items: sorted.slice((page - 1) * size, page * size) };
    }
    const fm = p.match(/^\/formasi\/([0-9a-f]{40})$/);
    if (fm) {
      await loadStaticFormasi();
      const row = ST.byKey.get(fm[1]);
      if (!row) throw new Error('Formasi tidak ditemukan.');
      return { ...row, persyaratan: (row.syarat_hash && ST.syarat[row.syarat_hash]) || [] };
    }
    if (p === '/jurusan') {
      const all = await loadStaticFormasi();
      const m = matchStatic(all, q);
      const byI = new Map(), byJ = new Map(), byP = new Map();
      for (const r of m) {
        const i = byI.get(r.instansi) || { instansi: r.instansi, n: 0, j: 0 }; i.n++; i.j += r.jumlah; byI.set(r.instansi, i);
        const j = byJ.get(r.nama_jabatan) || { nama_jabatan: r.nama_jabatan, n: 0, j: 0 }; j.n++; j.j += r.jumlah; byJ.set(r.nama_jabatan, j);
        const k = r.jenis_pengadaan || '-'; byP.set(k, (byP.get(k) || 0) + r.jumlah);
      }
      return {
        formasi: m.length, jumlah: m.reduce((s, x) => s + x.jumlah, 0), instansi_count: byI.size,
        instansi: [...byI.values()].sort((a, b) => b.j - a.j),
        jabatan: [...byJ.values()].sort((a, b) => b.j - a.j).slice(0, 8),
        pengadaan: [...byP.entries()].map(([name, j]) => ({ name, j })).sort((a, b) => b.j - a.j),
      };
    }
    if (p === '/watches') {
      const all = await loadStaticFormasi();
      return { items: readWatches().map(w => {
        const m = matchStatic(all, w.params);
        return { ...w, total: m.length, jumlah: m.reduce((s, x) => s + x.jumlah, 0), baru: matchStatic(m, { baru: '7' }).length };
      }) };
    }
    if (p === '/alerts') return { items: [] };
    if (/^\/runs\/\d+\/changes$/.test(p)) return { run: null, groups: [], items: [] };
  }
  if (method === 'POST') {
    if (p === '/watches') {
      const body = opt.body || {};
      const params = Object.fromEntries(Object.entries(body.params || {}).filter(([, v]) => v && String(v).trim()));
      if (!Object.keys(params).length) throw new Error('Isi minimal satu filter untuk dipantau.');
      const list = readWatches();
      const id = Date.now();
      list.unshift({ id, label: (body.label || '').trim() || Object.values(params).join(' · '), params, created: new Date().toISOString() });
      saveWatches(list);
      return { id };
    }
    if (p === '/alerts/seen') return { ok: true };
    if (p === '/refresh') throw new Error('Pada versi publik (GitHub Pages), data diperbarui otomatis tiap jam oleh GitHub Actions.');
  }
  if (method === 'DELETE') {
    const wm = p.match(/^\/watches\/(\d+)$/);
    if (wm) { saveWatches(readWatches().filter(w => String(w.id) !== wm[1])); return { ok: true }; }
  }
  throw new Error('Endpoint tidak tersedia pada mode statis.');
}

async function api(path, opt = {}) {
  if (await detectMode()) return staticApi(path, opt);
  const r = await fetch('/api' + path, {
    method: opt.method || 'GET',
    headers: opt.body ? { 'Content-Type': 'application/json' } : {},
    body: opt.body ? JSON.stringify(opt.body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
  return j;
}
const qs = o => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== '' && v != null)).toString();
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

/* ---------- format ---------- */
const nf = new Intl.NumberFormat('id-ID');
const fmt = n => (n == null ? '-' : nf.format(n));
const rupiah = n => (n == null ? '-' : 'Rp' + nf.format(n));
const fmtDT = iso => new Date(iso).toLocaleString('id-ID', {
  timeZone: 'Asia/Jakarta', day: 'numeric', month: 'long', year: 'numeric',
  hour: '2-digit', minute: '2-digit', hour12: false }) + ' WIB';
const fmtD = d => new Date(d + 'T00:00:00Z').toLocaleDateString('id-ID', {
  timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });
function ago(iso) {
  const s = Math.max(0, (Date.now() - new Date(iso)) / 1000);
  if (s < 60) return 'baru saja';
  if (s < 3600) return Math.floor(s / 60) + ' menit lalu';
  if (s < 86400) return Math.floor(s / 3600) + ' jam lalu';
  return Math.floor(s / 86400) + ' hari lalu';
}
const todayWIB = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

function phase(ev) {
  const t = todayWIB();
  if (t < ev.mulai) return { key: 'next', label: 'Akan datang', days: daysBetween(t, ev.mulai), text: 'hari lagi', note: 'mulai ' + fmtD(ev.mulai) };
  if (t <= ev.selesai) return { key: 'live', label: 'Berlangsung', days: daysBetween(t, ev.selesai), text: 'hari lagi', note: 'berakhir ' + fmtD(ev.selesai) };
  return { key: 'done', label: 'Selesai', days: 0, text: 'selesai', note: fmtD(ev.mulai) + ' s.d. ' + fmtD(ev.selesai) };
}

function richText(s) {
  const f = document.createDocumentFragment();
  let bold = false;
  for (const part of String(s).split(/(<\/?b>)/i)) {
    if (/^<b>$/i.test(part)) bold = true;
    else if (/^<\/b>$/i.test(part)) bold = false;
    else if (part) { const t = part.replace(/<[^>]+>/g, ''); f.append(bold ? el('strong', {}, t) : document.createTextNode(t)); }
  }
  return f;
}

const LABELS = { q: 'kata', jurusan: 'jurusan', instansi: 'instansi', pengadaan: 'jenis', jenis: 'formasi', lokasi: 'lokasi', jenjang: 'jenjang' };
const describe = p => Object.entries(p).filter(([k]) => LABELS[k]).map(([, v]) => v).join(' · ');

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, 3500);
}

/* ---------- state ---------- */
const S = { status: null, summary: null, facets: null, jadwal: null };
let routeToken = 0;
const app = $('#app');

async function loadCore() {
  const [status, summary, facets, jadwal] = await Promise.all([
    api('/status'), api('/summary'), api('/facets'), api('/jadwal')]);
  Object.assign(S, { status, summary, facets, jadwal });
  if (jadwal.official_url) $('#officialLink').href = jadwal.official_url;
  updateBadge();
  if (staticMode) setTimeout(() => { loadStaticFormasi().catch(() => {}); }, 300);
}
function updateBadge() {
  const n = S.status ? S.status.unseen_alerts : 0;
  const b = $('#badge'); b.textContent = n > 99 ? '99+' : n; b.hidden = !n;
}

/* ---------- status & refresh ---------- */
function statusLine() {
  const st = S.status, ok = st.last_ok, last = st.last_run;
  const failing = last && !last.ok;
  const dot = el('span', { class: 'dot' + (st.running ? ' busy' : failing ? ' bad' : '') });
  const txt = st.running ? 'Mengambil data terbaru dari BKN…'
    : ok ? 'Diperbarui ' + fmtDT(ok.ts) : 'Belum ada data';
  const btn = st.static
    ? el('span', {}, '· diperbarui otomatis tiap jam')
    : el('button', { class: 'link-btn', onclick: refreshNow, disabled: st.running }, 'Perbarui sekarang');
  return el('div', { class: 'upd' }, dot, txt,
    failing && !st.running ? el('span', { title: last.error }, '· pengecekan terakhir gagal') : null,
    ok && !st.running && !st.static ? el('span', {}, '· dicek ' + ago(last ? last.ts : ok.ts)) : null,
    btn);
}

let polling = false;
async function refreshNow() {
  try {
    const r = await api('/refresh', { method: 'POST', body: {} });
    if (!r.running) return;
  } catch (e) { toast(e.message); return; }
  await waitForRun();
}
async function waitForRun() {
  if (polling) return;
  polling = true;
  S.status = { ...S.status, running: true }; route(true);
  try {
    for (let i = 0; i < 160; i++) {
      await new Promise(r => setTimeout(r, 1500));
      const st = await api('/status');
      if (!st.running) {
        await loadCore();
        const l = st.last_run;
        toast(!l.ok ? 'Gagal mengambil data: ' + l.error : l.unchanged ? 'Tidak ada perubahan.'
          : l.baseline ? 'Data awal tersimpan.'
            : `Diperbarui: +${l.n_baru} baru, −${l.n_dihapus} dihapus, ${l.n_ubah} berubah.`);
        break;
      }
    }
  } catch (e) { toast(e.message); }
  polling = false; route(true);
}

let lastSeenRun = null;
async function pollStatus() {
  try {
    const st = await api('/status');
    const prevRun = S.status && S.status.last_ok && S.status.last_ok.id;
    S.status = st; updateBadge();
    const a = st.latest_alert, stored = +(localStorage.getItem('lastAlert') || 0);
    if (a && a.id > stored) {
      if (stored && 'Notification' in window && Notification.permission === 'granted') new Notification(a.title, { body: a.message });
      localStorage.setItem('lastAlert', a.id);
    }
    const nowRun = st.last_ok && st.last_ok.id;
    if (prevRun && nowRun && nowRun !== prevRun && !polling) { await loadCore(); route(true); }
  } catch (_) { /* server sementara tidak terjangkau */ }
}

/* ---------- hero ---------- */
function hero() {
  const sm = S.summary, tgt = S.jadwal.target_instansi;
  const byId = id => S.jadwal.items.find(e => e.id === id);
  const reg = byId('pendaftaran'), skd = byId('skd');
  const cards = [
    el('div', { class: 'stat' }, el('div', { class: 'k' }, 'Formasi nasional'),
      el('div', { class: 'v gold' }, fmt(sm.jumlah)), el('div', { class: 's' }, `dari ${sm.instansi_count} instansi pusat`)),
    el('div', { class: 'stat' }, el('div', { class: 'k' }, 'Sudah umumkan angka'),
      el('div', { class: 'v' }, fmt(sm.instansi_count), el('small', {}, '/ ' + tgt)),
      el('div', { class: 'bar' }, el('i', { style: `width:${Math.min(100, sm.instansi_count / tgt * 100)}%` }))),
  ];
  for (const [ev, title] of [[reg, 'Pendaftaran SSCASN'], [skd, 'Menuju SKD']]) {
    if (!ev) continue;
    const p = phase(ev), total = Math.max(1, daysBetween(ev.mulai, ev.selesai));
    const pct = p.key === 'live' ? (total - p.days) / total * 100 : p.key === 'done' ? 100 : 0;
    cards.push(el('div', { class: 'stat' }, el('div', { class: 'k' }, title),
      p.key === 'done' ? el('div', { class: 'v' }, 'Selesai')
        : el('div', { class: 'v' }, fmt(p.days), el('small', {}, p.key === 'next' ? 'hari lagi mulai' : 'hari lagi')),
      ev === reg ? el('div', { class: 'bar gold' }, el('i', { style: `width:${pct}%` })) : null,
      el('div', { class: 's' }, fmtD(ev.mulai) + ' s.d. ' + fmtD(ev.selesai))));
  }
  return el('section', { class: 'hero' }, el('div', { class: 'hero-in' },
    statusLine(),
    el('div', { class: 'hero-row' },
      el('div', {}, el('h1', {}, 'Pantau Formasi ', el('em', {}, 'CPNS 2026')),
        el('p', { class: 'dev-credit' }, 'Pengembang: Hendra Gunawan, S.Kom.'),
        el('p', {}, 'Formasi tiap instansi, rincian jabatan, dan jadwal resmi.')),
      el('div', { class: 'hero-actions' },
        el('a', { class: 'btn gold', href: '#/formasi' }, '📋 Buka daftar formasi'),
        el('a', { class: 'btn ghost', href: '#/instansi', onclick: e => { e.preventDefault(); const i = $('#jurInput'); if (i) { i.scrollIntoView({ behavior: 'smooth', block: 'center' }); i.focus(); } } }, '🔎 Cari sesuai jurusan'))),
    el('div', { class: 'stats' }, cards)));
}

/* ---------- jurusan ---------- */
const CHIPS = [
  ['Kehutanan', 'kehutanan'], ['Pertanian', 'pertanian'], ['Akuntansi', 'akuntansi'], ['Hukum', 'hukum'],
  ['Informatika & Komputer', 'informatika|komputer|sistem informasi|teknologi informasi'],
  ['Manajemen', 'manajemen'], ['Ekonomi', 'ekonomi'], ['Administrasi', 'administrasi'],
  ['Perpajakan', 'pajak|perpajakan'], ['Komunikasi', 'komunikasi'], ['Statistika', 'statistik'],
  ['Teknik Sipil', 'teknik sipil'], ['Psikologi', 'psikologi'],
  ['Kesehatan', 'kesehatan|keperawatan|kedokteran|kebidanan|farmasi|gizi'],
  ['SMA/SMK', 'slta'], ['Lulusan D-III', 'd-iii']];

function jurusanPanel() {
  const result = el('div', {});
  const chipBox = el('div', { class: 'chips' });
  let seq = 0, active = null;
  async function run(value, label) {
    const my = ++seq;
    result.replaceChildren();
    if (!value || !value.trim()) return;
    result.append(el('div', { class: 'small muted', style: 'margin-top:14px' }, '⏳ Memuat data formasi sesuai jurusan…'),
      el('div', { class: 'skel', style: 'margin-top:8px' }));
    try {
      const d = await api('/jurusan?' + qs({ jurusan: value }));
      if (my !== seq) return;
      result.replaceChildren(jurusanResult(d, value, label || value));
    } catch (e) { if (my === seq) result.replaceChildren(el('div', { class: 'err', style: 'margin-top:14px' }, e.message)); }
  }
  const box = combo({
    placeholder: 'Ketik atau pilih jurusan, mis. Akuntansi, Hukum, Teknik Sipil, SMA',
    options: (S.facets && S.facets.jurusan) || [],
    useAlias: true,
    onSelect: v => { active = null; markChips(); run(v); },
  });
  const input = $('input', box);
  input.id = 'jurInput';
  function markChips() { for (const c of chipBox.children) c.classList.toggle('on', c.dataset.v === active); }
  for (const [label, v] of CHIPS) {
    chipBox.append(el('button', { class: 'chip', type: 'button', 'data-v': v, onclick: () => {
      active = active === v ? null : v; markChips();
      input.value = active ? label : '';
      const clr = $('.combo-btn button', box);
      if (clr) clr.hidden = !input.value;
      run(active || '', label);
    } }, label));
  }
  return el('div', { class: 'card' },
    el('div', { class: 'row' }, el('h3', {}, '🎓 Cari formasi sesuai jurusanmu'), el('span', { class: 'small muted right' },
      `Dari data SSCASN: ${S.summary.instansi_count} instansi, ${fmt(S.summary.formasi)} formasi`)),
    el('div', { style: 'margin-top:14px' }, box), chipBox, result);
}

function jurusanResult(d, value, label) {
  if (!d.formasi) return el('div', { class: 'result empty' }, `Belum ada formasi untuk “${label}”. Coba kata lain atau pilih dari daftar drop-down di atas.`,
    el('div', { style: 'margin-top:10px' }, watchBtn({ jurusan: value }, label)));
  const max = Math.max(...d.instansi.map(i => i.j));
  return el('div', { class: 'result' },
    el('h4', {}, `Formasi untuk “${label}” di semua instansi`),
    el('div', { class: 'small muted' }, 'Ketuk nama instansi atau jabatan untuk melihat rincian formasinya.'),
    el('div', { class: 'mini' },
      el('div', {}, el('b', {}, fmt(d.jumlah)), el('span', { class: 'small muted' }, 'posisi')),
      el('div', {}, el('b', {}, fmt(d.formasi)), el('span', { class: 'small muted' }, 'formasi')),
      el('div', {}, el('b', {}, fmt(d.instansi_count)), el('span', { class: 'small muted' }, 'instansi'))),
    d.instansi.map(i => el('a', { class: 'hbar', href: '#/formasi?' + qs({ jurusan: value, instansi: i.instansi }), style: 'text-decoration:none;color:inherit' },
      el('span', { class: 'n', title: i.instansi }, i.instansi),
      el('span', { class: 't' }, el('i', { style: `width:${i.j / max * 100}%` })),
      el('span', {}, fmt(i.j)))),
    el('h4', { style: 'margin-top:16px' }, 'Jabatan terbanyak'),
    d.jabatan.map(j => el('a', { class: 'grp', href: '#/formasi?' + qs({ jurusan: value, q: j.nama_jabatan }), style: 'text-decoration:none;color:inherit' },
      el('span', { class: 'grow' }, j.nama_jabatan), el('b', {}, fmt(j.j)))),
    el('div', { class: 'row', style: 'margin-top:14px' },
      el('a', { class: 'btn', href: '#/formasi?' + qs({ jurusan: value }) }, `Lihat semua ${fmt(d.formasi)} formasi →`),
      watchBtn({ jurusan: value }, label)));
}

function watchBtn(params, label) {
  return el('button', { class: 'btn line', type: 'button', onclick: async () => {
    const name = prompt('Nama pantauan:', label || describe(params));
    if (name === null) return;
    try { await api('/watches', { method: 'POST', body: { label: name, params } }); toast('Pantauan disimpan. Kamu akan diberi tahu bila ada formasi baru yang cocok.'); }
    catch (e) { toast(e.message); }
  } }, '🔔 Pantau ini');
}

/* ---------- tab: instansi ---------- */
async function viewInstansi(tok) {
  if (!S.summary.formasi) return viewEmpty();
  const grid = el('div', { class: 'grid' });
  const q = el('input', { class: 'field', type: 'search', placeholder: 'Cari instansi…', 'aria-label': 'Cari instansi' });
  const sort = el('select', { class: 'field', 'aria-label': 'Urutkan' },
    el('option', { value: 'jumlah' }, 'Formasi terbanyak'), el('option', { value: 'nama' }, 'Nama A–Z'), el('option', { value: 'baru' }, 'Terbaru muncul'));
  function draw() {
    const term = q.value.toLowerCase();
    let list = S.summary.instansi.filter(i => i.instansi.toLowerCase().includes(term));
    if (sort.value === 'nama') list = [...list].sort((a, b) => a.instansi.localeCompare(b.instansi));
    if (sort.value === 'baru') list = [...list].sort((a, b) => (b.first_seen || '').localeCompare(a.first_seen || '') || b.jumlah - a.jumlah);
    grid.replaceChildren(...list.map(instansiCard));
    if (!list.length) grid.append(el('div', { class: 'empty' }, 'Instansi tidak ditemukan.'));
  }
  q.addEventListener('input', draw); sort.addEventListener('change', draw);
  draw();
  const sm = S.summary, tgt = S.jadwal.target_instansi;
  app.replaceChildren(hero(),
    el('h2', { class: 'sec' }, 'Instansi & Formasi'),
    el('p', { class: 'sub' }, `${sm.instansi_count} dari ${tgt} instansi pusat sudah mengumumkan formasi. Sisanya akan muncul di sini otomatis begitu BKN menayangkannya.`),
    jurusanPanel(),
    el('h2', { class: 'sec' }, 'Semua instansi'),
    el('div', { class: 'toolbar' }, q, sort),
    grid);
}

function instansiCard(i) {
  const tags = Object.entries(i.pengadaan).sort((a, b) => b[1] - a[1]).map(([k, v]) =>
    el('span', { class: 'tag ' + (k.startsWith('PPPK') ? 'pppk' : k === 'CPNS' ? 'cpns' : '') }, `${k} ${fmt(v)}`));
  return el('div', { class: 'card ins' },
    i.is_new ? el('span', { class: 'tag new new-flag' }, 'BARU') : null,
    el('h3', {}, i.instansi),
    el('div', { class: 'big' }, fmt(i.jumlah), ' ', el('small', {}, 'posisi')),
    el('div', { class: 'small muted' }, `${fmt(i.formasi)} baris formasi`),
    el('div', {}, tags),
    el('div', { class: 'foot-row' },
      el('span', { class: 'small muted' }, i.first_seen ? 'Terpantau ' + ago(i.first_seen) : ''),
      el('a', { class: 'btn sm', href: '#/formasi?' + qs({ instansi: i.instansi }) }, 'Lihat formasi →')));
}

function viewEmpty() {
  app.replaceChildren(el('section', { class: 'hero' }, el('div', { class: 'hero-in' }, statusLine(),
    el('h1', {}, 'Pantau Formasi ', el('em', {}, 'CPNS 2026')),
    el('p', { class: 'dev-credit' }, 'Pengembang: Hendra Gunawan, S.Kom.'))),
  el('div', { class: 'card empty', style: 'margin-top:20px' },
    el('h3', {}, S.status.running ? 'Mengambil data pertama dari SSCASN…' : 'Belum ada data formasi'),
    el('p', {}, S.status.last_run && !S.status.last_run.ok ? 'Pengecekan terakhir gagal: ' + S.status.last_run.error : 'Pemantau akan mengambil data otomatis. Kamu juga bisa menekan “Perbarui sekarang”.')));
  if (!S.status.running) return;
  waitForRun();
}

/* ---------- tab: daftar formasi ---------- */
const SORTS = [['jumlah', 'Posisi terbanyak'], ['baru', 'Terbaru muncul'], ['instansi', 'Instansi A–Z'], ['jabatan', 'Jabatan A–Z'], ['gaji', 'Penghasilan tertinggi']];

function combo({ placeholder, options, value, onSelect, wide, useAlias }) {
  const opts = (options || []).map(o => ({ name: o.name, n: o.n, low: o.name.toLowerCase() }));
  const inp = el('input', { class: 'field', type: 'text', placeholder, 'aria-label': placeholder, value: value || '', autocomplete: 'off' });
  const clr = el('button', { type: 'button', 'aria-label': 'Hapus', title: 'Hapus', hidden: !value, onclick: () => {
    inp.value = ''; clr.hidden = true; onSelect(''); close(); inp.focus();
  } }, '✕');
  const tog = el('button', { type: 'button', 'aria-label': 'Buka daftar', onclick: () => {
    if (menu.hidden) { render(inp.value); menu.hidden = false; inp.focus(); } else close();
  } }, '▾');
  const menu = el('div', { class: 'combo-menu', hidden: true, role: 'listbox' });
  const wrap = el('div', { class: 'combo' + (wide ? ' wide' : '') }, inp, el('div', { class: 'combo-btn' }, clr, tog), menu);

  function close() { menu.hidden = true; }
  function render(q) {
    const raw = (q || '').trim().toLowerCase();
    const toks = raw.split(/\s+/).filter(Boolean);
    const alts = useAlias && raw && ALIAS[raw] ? ALIAS[raw] : null;
    const hit = !toks.length ? opts : opts.filter(o =>
      (alts && alts.some(a => o.low.includes(a))) || toks.every(t => o.low.includes(t)));
    const shown = hit.slice(0, 60);
    const nodes = shown.map(o => el('button', {
      type: 'button', class: 'combo-opt' + (o.name === inp.value ? ' on' : ''),
      onmousedown: e => e.preventDefault(),
      onclick: () => { inp.value = o.name; clr.hidden = false; close(); onSelect(o.name); },
    }, el('span', {}, o.name), o.n != null ? el('span', { class: 'cnt' }, fmt(o.n)) : null));
    if (!nodes.length) nodes.push(el('div', { class: 'combo-note' }, 'Tidak ada pilihan yang cocok.'));
    else if (hit.length > shown.length) nodes.push(el('div', { class: 'combo-note' }, `Menampilkan ${shown.length} dari ${fmt(hit.length)} pilihan — ketik lebih spesifik.`));
    menu.replaceChildren(...nodes);
  }

  const debounced = debounce(v => onSelect(v), 350);
  inp.addEventListener('focus', () => { render(inp.value); menu.hidden = false; });
  inp.addEventListener('input', () => {
    clr.hidden = !inp.value;
    render(inp.value);
    menu.hidden = false;
    debounced(inp.value.trim());
  });
  inp.addEventListener('keydown', e => {
    if (e.key === 'Escape') close();
    if (e.key === 'Enter') { close(); onSelect(inp.value.trim()); }
  });
  document.addEventListener('click', e => { if (!wrap.contains(e.target)) close(); });
  return wrap;
}

async function viewFormasi(params) {
  const fp = { q: '', jurusan: '', lokasi: '', instansi: '', pengadaan: '', jenis: '', jenjang: '', baru: '', sort: 'jumlah', page: '1', ...params };
  const F = S.facets;
  const sel = (key, label, opts) => el('select', { class: 'field', 'aria-label': label, value: fp[key], onchange: e => { fp[key] = e.target.value; fp.page = '1'; sync(); } },
    el('option', { value: '' }, label), opts.map(o => el('option', { value: o.name }, o.n != null ? `${o.name} (${fmt(o.n)})` : o.name)));
  const pick = (key, placeholder, opts, extra = {}) => combo({
    placeholder, options: opts, value: fp[key], ...extra,
    onSelect: v => { if (fp[key] === v) return; fp[key] = v; fp.page = '1'; sync(); },
  });
  const list = el('div', { class: 'list' }), info = el('div', { class: 'summary-line' }), pager = el('div', { class: 'pager' });
  const newBox = el('label', { class: 'small', style: 'display:flex;gap:6px;align-items:center' },
    el('input', { type: 'checkbox', checked: fp.baru ? true : null, onchange: e => { fp.baru = e.target.checked ? '7' : ''; fp.page = '1'; sync(); } }), 'Hanya yang baru (7 hari)');
  const sortSel = el('select', { class: 'field', 'aria-label': 'Urutkan', value: fp.sort, onchange: e => { fp.sort = e.target.value; fp.page = '1'; sync(); } },
    SORTS.map(([v, l]) => el('option', { value: v }, l)));
  app.replaceChildren(
    el('h2', { class: 'sec' }, 'Daftar Formasi'),
    el('p', { class: 'sub' }, 'Pilih atau ketik jabatan, jurusan, lokasi penempatan, maupun instansi.'),
    el('div', { class: 'filters' },
      pick('q', 'Pilih atau ketik jabatan…', F.jabatan || [], { wide: true }),
      pick('jurusan', 'Pilih atau ketik jurusan…', F.jurusan || [], { useAlias: true }),
      pick('lokasi', 'Pilih atau ketik lokasi…', F.lokasi || []),
      sel('instansi', 'Semua instansi', F.instansi), sel('pengadaan', 'Semua jenis', F.pengadaan),
      sel('jenis', 'Semua jenis formasi', F.jenis), sel('jenjang', 'Semua jenjang', F.jenjang)),
    el('div', { class: 'row', style: 'margin-bottom:6px' }, newBox, el('span', { class: 'right' }, sortSel)),
    info, list, pager);

  let seq = 0;
  function sync() { history.replaceState(null, '', '#/formasi?' + qs(fp)); load(); }
  async function load() {
    const my = ++seq;
    list.replaceChildren(el('div', { class: 'skel' }), el('div', { class: 'skel' }), el('div', { class: 'skel' }));
    try {
      const d = await api('/formasi?' + qs({ ...fp, size: 25 }));
      if (my !== seq) return;
      const filt = { ...fp }; delete filt.sort; delete filt.page; delete filt.baru;
      const canWatch = Object.values(filt).some(Boolean);
      const infoNodes = [el('span', {}, el('b', {}, fmt(d.total)), ' formasi · ', el('b', {}, fmt(d.jumlah)), ' posisi')];
      if (canWatch) infoNodes.push(el('span', { class: 'right' }, watchBtn(filt, describe(filt))));
      info.replaceChildren(...infoNodes);
      list.replaceChildren(...d.items.map(formasiItem));
      if (!d.items.length) list.append(el('div', { class: 'card empty' }, 'Tidak ada formasi yang cocok dengan filter ini.'));
      const pages = Math.max(1, Math.ceil(d.total / d.size));
      pager.replaceChildren(
        el('button', { class: 'btn line sm', disabled: d.page <= 1, onclick: () => { fp.page = String(d.page - 1); sync(); window.scrollTo(0, 0); } }, '← Sebelumnya'),
        el('span', { class: 'small muted' }, `Halaman ${d.page} dari ${fmt(pages)}`),
        el('button', { class: 'btn line sm', disabled: d.page >= pages, onclick: () => { fp.page = String(d.page + 1); sync(); window.scrollTo(0, 0); } }, 'Berikutnya →'));
    } catch (e) { if (my === seq) list.replaceChildren(el('div', { class: 'err' }, e.message)); }
  }
  load();
}

function formasiItem(f) {
  const pend = f.nama_pendidikan ? f.nama_pendidikan.split('|').map(s => s.trim()) : [];
  return el('button', { class: 'item', type: 'button', onclick: () => openDetail(f.key) },
    el('div', { class: 'main' },
      el('div', { class: 'ttl' }, f.nama_jabatan || '(tanpa nama jabatan)'),
      el('div', { class: 'meta' }, `${f.instansi} · ${f.lokasi || 'lokasi belum ditentukan'}`),
      el('div', {},
        f.is_new ? el('span', { class: 'tag new' }, 'BARU') : null,
        el('span', { class: 'tag ' + (f.jenis_pengadaan && f.jenis_pengadaan.startsWith('PPPK') ? 'pppk' : 'cpns') }, f.jenis_pengadaan),
        f.jenis_formasi && f.jenis_formasi !== 'UMUM' ? el('span', { class: 'tag' }, f.jenis_formasi) : null,
        f.butuh_str ? el('span', { class: 'tag warn' }, 'Wajib STR') : null,
        pend.length ? el('span', { class: 'tag', title: pend.join(' | ') }, pend.length > 1 ? `${pend[0]} +${pend.length - 1}` : pend[0]) : null)),
    el('div', { class: 'qty' }, el('b', {}, fmt(f.jumlah)), el('span', {}, 'posisi'),
      f.gaji_min ? el('div', { class: 'small muted' }, rupiah(f.gaji_min)) : null));
}

/* ---------- detail ---------- */
let lastFocus = null;
function closeDrawer() {
  $('#drawer').hidden = true; $('#backdrop').hidden = true; document.body.style.overflow = '';
  if (lastFocus) lastFocus.focus();
}
async function openDetail(key) {
  const dr = $('#drawer');
  lastFocus = document.activeElement;
  dr.replaceChildren(el('button', { class: 'x', onclick: closeDrawer, 'aria-label': 'Tutup' }, '✕'), el('div', { class: 'skel', style: 'margin-top:40px' }));
  dr.hidden = false; $('#backdrop').hidden = false; document.body.style.overflow = 'hidden';
  $('.x', dr).focus();
  try {
    const f = await api('/formasi/' + key);
    const pend = f.nama_pendidikan ? f.nama_pendidikan.split('|').map(s => s.trim()).filter(Boolean) : [];
    const row = (k, v) => v == null || v === '' ? null : [el('dt', {}, k), el('dd', {}, v)];
    dr.replaceChildren(...[
      el('button', { class: 'x', onclick: closeDrawer, 'aria-label': 'Tutup' }, '✕'),
      el('h2', {}, f.nama_jabatan), el('div', { class: 'muted' }, f.instansi),
      el('div', { style: 'margin-top:8px' },
        el('span', { class: 'tag ' + (f.jenis_pengadaan && f.jenis_pengadaan.startsWith('PPPK') ? 'pppk' : 'cpns') }, f.jenis_pengadaan),
        f.jenis_formasi ? el('span', { class: 'tag' }, f.jenis_formasi) : null,
        f.butuh_str ? el('span', { class: 'tag warn' }, 'Wajib STR') : null,
        f.disabilitas === 1 ? el('span', { class: 'tag', title: 'Menurut data BKN (is_disabilitas = 1)' }, 'Disabilitas ✓') : null),
      el('dl', { class: 'kv' },
        row('Jumlah formasi', fmt(f.jumlah) + ' posisi'), row('Lokasi', f.lokasi),
        row('Jenjang', f.group_pendidikan), row('Usia', f.usia_min || f.usia_max ? `${f.usia_min ?? '?'}–${f.usia_max ?? '?'} tahun` : null),
        row('Penghasilan', f.gaji_min ? rupiah(f.gaji_min) + (f.gaji_max && f.gaji_max !== f.gaji_min ? ' – ' + rupiah(f.gaji_max) : '') : null),
        row('Seleksi', f.nama_event), row('Kode jabatan', f.jabatan_kode),
        row('Terpantau', f.first_ts ? fmtDT(f.first_ts) + (f.first_baseline ? ' (data awal)' : '') : null)),
      pend.length ? [el('h4', {}, `Kualifikasi pendidikan (${pend.length})`), el('div', {}, pend.map(p => el('span', { class: 'tag' }, p)))] : null,
      f.jobdesc ? [el('h4', {}, 'Uraian tugas'), el('div', { class: 'jobdesc' }, f.jobdesc)] : null,
      f.persyaratan.length ? [el('h4', {}, 'Dokumen persyaratan'), el('ol', { class: 'reqs' },
        f.persyaratan.map(r => el('li', {}, richText(r.nama), r.mandatory ? null : el('em', { class: 'muted' }, ' (opsional)'))))] : null,
      el('div', { class: 'row', style: 'margin-top:20px' },
        el('a', { class: 'btn', href: S.jadwal.official_url, target: '_blank', rel: 'noopener' }, 'Buka SSCASN ↗'),
        watchBtn({ instansi: f.instansi, q: f.nama_jabatan }, f.nama_jabatan))
    ].flat().filter(Boolean));
    $('.x', dr).focus();
  } catch (e) { dr.append(el('div', { class: 'err', style: 'margin-top:40px' }, e.message)); }
}
$('#backdrop').addEventListener('click', closeDrawer);
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#drawer').hidden) closeDrawer(); });

/* ---------- tab: pantau ---------- */
const TYPE_LABEL = { baru: '🆕 Formasi baru', dihapus: '🗑️ Formasi dihapus', jumlah: '🔢 Kuota berubah', instansi_baru: '🏛️ Instansi baru', instansi_hilang: '🏛️ Instansi hilang' };

async function viewPantau(tok) {
  const [w, al, runs] = await Promise.all([api('/watches'), api('/alerts'), api('/runs')]);
  if (tok !== routeToken) return;
  const st = S.status, F = S.facets;
  const notifBtn = ('Notification' in window && Notification.permission === 'default')
    ? el('button', { class: 'btn line sm', onclick: async () => { await Notification.requestPermission(); route(true); } }, '🔔 Aktifkan notifikasi browser') : null;
  const monitor = el('div', { class: 'card' },
    el('div', { class: 'row' }, el('h3', {}, 'Status pemantau'), el('span', { class: 'right' }, notifBtn)),
    el('div', { class: 'row', style: 'margin-top:10px' },
      statusLine().children[0], el('span', {}, st.running ? 'Sedang mengambil data…' : st.last_ok ? 'Data terakhir: ' + fmtDT(st.last_ok.ts) : 'Belum ada data')),
    el('div', { class: 'small muted', style: 'margin-top:6px' },
      `Dicek otomatis tiap ${st.interval_minutes} menit` + (st.next_check ? ` · berikutnya ${ago(st.next_check).includes('lalu') ? 'segera' : new Date(st.next_check).toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit' }) + ' WIB'}` : '')),
    st.last_run && !st.last_run.ok ? el('div', { class: 'err small', style: 'margin-top:10px' }, 'Pengecekan terakhir gagal: ' + st.last_run.error) : null,
    el('div', { style: 'margin-top:12px' }, el('button', { class: 'btn sm', onclick: refreshNow, disabled: st.running }, '↻ Perbarui sekarang')));

  // form pantauan
  const f = { label: '', q: '', jurusan: '', instansi: '', pengadaan: '', lokasi: '' };
  const inp = (k, ph, wide) => el('input', { class: 'field' + (wide ? ' wide' : ''), placeholder: ph, 'aria-label': ph, oninput: e => { f[k] = e.target.value; } });
  const slc = (k, label, opts) => el('select', { class: 'field', 'aria-label': label, onchange: e => { f[k] = e.target.value; } },
    el('option', { value: '' }, label), opts.map(o => el('option', { value: o.name }, o.name)));
  const form = el('form', { class: 'form', onsubmit: async e => {
    e.preventDefault();
    const { label, ...params } = f;
    try { await api('/watches', { method: 'POST', body: { label, params } }); toast('Pantauan ditambahkan.'); route(true); } catch (er) { toast(er.message); }
  } }, inp('label', 'Nama pantauan (opsional)', true),
  combo({ placeholder: 'Pilih atau ketik jabatan…', options: F.jabatan || [], onSelect: v => { f.q = v; } }),
  combo({ placeholder: 'Pilih atau ketik jurusan…', options: F.jurusan || [], useAlias: true, onSelect: v => { f.jurusan = v; } }),
  slc('instansi', 'Instansi mana pun', F.instansi), slc('pengadaan', 'CPNS / PPPK', F.pengadaan),
  combo({ placeholder: 'Pilih atau ketik lokasi…', options: F.lokasi || [], onSelect: v => { f.lokasi = v; } }),
  el('button', { class: 'btn wide', type: 'submit' }, '＋ Tambah pantauan'));

  const watches = el('div', { class: 'card' }, el('h3', {}, '🔔 Pantauanku'),
    el('p', { class: 'small muted' }, 'Kamu diberi tahu saat ada formasi baru yang cocok dengan salah satu pantauan.'),
    w.items.length ? w.items.map(x => el('div', { class: 'watch' },
      el('div', { class: 'grow' }, el('b', {}, x.label), el('div', { class: 'small muted' }, describe(x.params)),
        el('div', { class: 'small' }, `${fmt(x.total)} formasi · ${fmt(x.jumlah)} posisi`, x.baru ? el('span', { class: 'tag new', style: 'margin-left:6px' }, `${x.baru} baru`) : null)),
      el('a', { class: 'btn line sm', href: '#/formasi?' + qs(x.params) }, 'Lihat'),
      el('button', { class: 'btn danger sm', onclick: async () => { if (!confirm(`Hapus pantauan “${x.label}”?`)) return; await api('/watches/' + x.id, { method: 'DELETE' }); route(true); } }, 'Hapus')))
      : el('div', { class: 'empty small' }, 'Belum ada pantauan. Buat di bawah, atau tekan “🔔 Pantau ini” saat mencari formasi.'),
    el('h4', { style: 'margin:16px 0 8px' }, 'Tambah pantauan baru'), form);

  const unseen = new Set(al.items.filter(a => !a.seen).map(a => a.id));
  const alerts = el('div', { class: 'card' }, el('h3', {}, 'Notifikasi'),
    el('div', { class: 'stack', style: 'margin-top:12px' }, al.items.length ? al.items.slice(0, 15).map(a =>
      el('div', { class: `alert ${a.kind}${unseen.has(a.id) ? ' unseen' : ''}` }, el('b', {}, a.title), el('div', { class: 'small' }, a.message),
        el('div', { class: 'small muted' }, ago(a.ts), a.params ? [' · ', el('a', { href: '#/formasi?' + qs({ ...a.params, baru: a.kind === 'watch' ? '7' : '' }) }, 'lihat')] : null)))
      : el('div', { class: 'empty small' }, 'Belum ada notifikasi. Setiap kali BKN menambah formasi baru yang cocok, ia muncul di sini.')));

  app.replaceChildren(el('h2', { class: 'sec' }, 'Pantau Formasi'), el('p', { class: 'sub' }, 'Aplikasi mengecek data BKN secara berkala dan mencatat setiap perubahan.'),
    monitor, el('div', { class: 'cols', style: 'margin-top:16px' }, watches, alerts),
    el('h2', { class: 'sec' }, 'Riwayat perubahan'),
    el('div', { class: 'card' }, runs.items.length ? runs.items.map(runRow) : el('div', { class: 'empty' }, 'Belum ada riwayat.')));
  if (unseen.size) { api('/alerts/seen', { method: 'POST', body: {} }).then(async () => { S.status = await api('/status'); updateBadge(); }); }
}

function runRow(r) {
  const body = el('div', { style: 'margin:8px 0 0 4px' });
  let loaded = false;
  const head = !r.ok ? el('span', { class: 'pill r' }, 'Gagal')
    : r.baseline ? el('span', { class: 'pill b' }, 'Data awal')
      : [r.n_baru ? el('span', { class: 'pill g' }, `+${fmt(r.n_baru)} baru`) : null,
        r.n_dihapus ? el('span', { class: 'pill r' }, `−${fmt(r.n_dihapus)} dihapus`) : null,
        r.n_ubah ? el('span', { class: 'pill y' }, `${fmt(r.n_ubah)} kuota berubah`) : null];
  const d = el('details', { class: 'run', ontoggle: async () => {
    if (!d.open || loaded || !r.ok) return;
    loaded = true;
    if (r.baseline) { body.append(el('div', { class: 'small muted' }, `Snapshot pertama: ${fmt(r.total_rows)} baris, ${fmt(r.total_jumlah)} posisi, ${r.instansi_count} instansi.`)); return; }
    try {
      const c = await api(`/runs/${r.id}/changes?limit=1`);
      const detail = el('div', {});
      for (const g of c.groups) {
        const isI = g.type.startsWith('instansi_');
        const box = el('div', {});
        const line = el('div', { class: 'grp' }, el('b', {}, TYPE_LABEL[g.type] || g.type), '·', g.instansi,
          isI ? (g.new_j ? el('span', { class: 'muted' }, `${fmt(g.new_j)} posisi`) : null)
            : el('span', { class: 'muted' }, `${fmt(g.n)} baris`),
          isI ? el('a', { href: '#/formasi?' + qs({ instansi: g.instansi }) }, 'lihat') :
            el('button', { class: 'link-btn', style: 'color:var(--navy-3)', onclick: async e => {
              e.target.remove();
              const it = await api(`/runs/${r.id}/changes?` + qs({ type: g.type, instansi: g.instansi, limit: 15 }));
              box.append(it.items.map(x => el('div', { class: 'chg' }, `${x.nama_jabatan} — ${x.lokasi || '-'}`,
                x.type === 'jumlah' ? ` (${x.old_jumlah} → ${x.new_jumlah})` : ` (${fmt(x.new_jumlah ?? x.old_jumlah)} posisi)`,
                x.type === 'baru' ? [' ', el('a', { href: '#', onclick: ev => { ev.preventDefault(); openDetail(x.key); } }, 'detail')] : null)));
              if (g.n > 15) box.append(el('div', { class: 'chg' }, `… dan ${fmt(g.n - 15)} lainnya`));
            } }, 'contoh'));
        detail.append(line, box);
      }
      body.replaceChildren(detail);
    } catch (e) { body.replaceChildren(el('div', { class: 'err small' }, e.message)); }
  } }, el('summary', {}, el('b', {}, fmtDT(r.ts)), head, el('span', { class: 'small muted right' }, ago(r.ts))),
  !r.ok ? el('div', { class: 'small', style: 'margin:6px 0 0 4px;color:var(--red)' }, r.error) : null, body);
  return d;
}

/* ---------- tab: jadwal ---------- */
async function viewJadwal() {
  const items = [...S.jadwal.items].sort((a, b) => a.mulai.localeCompare(b.mulai));
  app.replaceChildren(el('h2', { class: 'sec' }, 'Jadwal'),
    el('p', { class: 'sub' }, 'Tahapan seleksi CPNS 2026. Tanggal bisa diubah di config.json bila BKN mengubah jadwal.'),
    el('div', { class: 'tl' }, items.map(ev => {
      const p = phase(ev);
      return el('div', { class: 'ev ' + p.key }, el('div', { class: 'card' },
        el('div', { class: 'row' }, el('h3', {}, ev.judul),
          el('span', { class: 'pill right ' + (p.key === 'live' ? 'g' : p.key === 'next' ? 'y' : 'b') }, p.label)),
        el('div', { style: 'margin-top:6px' }, fmtD(ev.mulai) + ' s.d. ' + fmtD(ev.selesai)),
        p.key !== 'done' ? el('div', { class: 'small' }, el('b', {}, fmt(p.days) + ' hari lagi'), ' · ', p.note) : null,
        ev.catatan ? el('div', { class: 'small muted', style: 'margin-top:4px' }, ev.catatan) : null));
    })),
    el('div', { class: 'card' }, 'Pengumuman resmi, pengajuan sanggah, dan pendaftaran dilakukan di ',
      el('a', { href: S.jadwal.official_url, target: '_blank', rel: 'noopener' }, 'situs SSCASN BKN'), '.'));
}

/* ---------- router ---------- */
function parseHash() {
  const [name, query = ''] = location.hash.replace(/^#\/?/, '').split('?');
  return { name: name || 'instansi', params: Object.fromEntries(new URLSearchParams(query)) };
}
async function route(soft) {
  const { name, params } = parseHash();
  const tok = ++routeToken;
  for (const a of document.querySelectorAll('#tabs a')) a.classList.toggle('on', a.dataset.tab === name);
  if (!soft) window.scrollTo(0, 0);
  const scroll = window.scrollY;
  try {
    if (!S.summary) await loadCore();
    if (name === 'formasi') await viewFormasi(params);
    else if (name === 'pantau') await viewPantau(tok);
    else if (name === 'jadwal') await viewJadwal();
    else await viewInstansi(tok);
    if (soft) window.scrollTo(0, scroll);
  } catch (e) {
    app.replaceChildren(el('div', { class: 'err', style: 'margin-top:24px' }, 'Tidak dapat memuat data: ' + e.message,
      el('div', {}, el('button', { class: 'btn sm', style: 'margin-top:10px', onclick: () => location.reload() }, 'Coba lagi'))));
  }
}
window.addEventListener('hashchange', () => { if (!$('#drawer').hidden) closeDrawer(); route(); });
route();
setInterval(pollStatus, 60000);
