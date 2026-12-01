import { qualifications, matchedQualification, educationLevel } from './education.mjs';
const $=id=>document.getElementById(id);
const paths={radar:'M3 12a9 9 0 1 0 9-9 M7 12a5 5 0 1 0 5-5 M12 12l8-8',external:'M14 3h7v7 M21 3l-11 11 M10 5H4v15h15v-6',sync:'M20 7a9 9 0 0 0-15-1L3 9m0-6v6h6 M4 17a9 9 0 0 0 15 1l2-3m0 6v-6h-6',search:'M16 16l5 5 M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0',bookmark:'M5 3h14v18l-7-5-7 5z',signal:'M3 20h2v-4H3z M10 20h2V9h-2z M17 20h2V3h-2z',building:'M2 8l10-6 10 6z M4 21h16 M6 11v7m6-7v7m6-7v7',people:'M15 21v-3a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v3 M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M16 4a4 4 0 0 1 0 7m1 4a4 4 0 0 1 4 4',calendar:'M3 5h18v16H3z M3 10h18 M7 2v6m10-6v6',clock:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0 M12 6v6l4 2'};
function icon(k){return '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+paths[k]+'"/></svg>'}
document.querySelectorAll('[data-i]').forEach(el=>el.innerHTML=icon(el.dataset.i));
const verifiedTime = Date.parse('2026-12-01T06:32:00+07:00');
const portalTotals = {
 'Badan Gizi Nasional': 552,
 'Badan Intelijen Negara': 202,
 'Badan Pemeriksa Keuangan': 51,
 'Badan Pengawasan Keuangan dan Pembangunan': 27,
 'Badan Pusat Statistik': 135,
 'Badan Siber dan Sandi Negara': 2,
 'Kejaksaan Republik Indonesia': 30,
 'Kementerian Agama': 2319,
 'Kementerian Hak Asasi Manusia': 16,
 'Kementerian Hukum': 53,
 'Kementerian Imigrasi dan Pemasyarakatan': 206,
 'Kementerian Kehutanan': 3782,
 'Kementerian Kelautan dan Perikanan': 606,
 'Kementerian Kependudukan Dan Pembangunan Keluarga/Badan Kependudukan Dan Keluarga Berencana Nasional': 173,
 'Kementerian Kesehatan': 9922,
 'Kementerian Keuangan': 158,
 'Kementerian Koperasi': 274,
 'Kementerian Luar Negeri': 24,
 'Kementerian Pertanian': 1013,
 'Kepolisian Negara': 633,
 'Mahkamah Agung RI': 22
};
const countText = count => count.toLocaleString('id-ID');
const announcementSources = {
 'Kementerian Kesehatan': 'https://casn.kemkes.go.id/KebutuhanTeknis.rpd',
 'Kementerian Keuangan': 'https://rekrutmen.kemenkeu.go.id/pengumuman/fc64ddd7-7a0d-40a1-9f47-07e5f11396ef',
 'Kementerian Pertanian': 'https://casn.pertanian.go.id/2026/formasi',
 'Kementerian Luar Negeri': 'https://e-casn.kemlu.go.id/pengumuman/detail/343243399'
};
let selectedAgency = '';
const registrationDeadline = Date.parse('2026-12-21');
const wibCalendar = new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Jakarta', dateStyle:'short'});
function daysUntilDeadline() {
 return Math.max(0, (registrationDeadline - Date.parse(wibCalendar.format(new Date()))) / 86_400_000);
}
function displayDirectory(totals, detailCounts, source){
 const names = Object.keys(totals).sort((a,b)=>a.localeCompare(b,'id'));
 const total = Object.values(totals).reduce((sum, count)=>sum + count, 0);
 const scope = 'Seleksi CASN Nasional 2026';
 const metrics = [
   ['building', 'Instansi', names.length, scope],
   ['people', 'Total formasi SSCASN', total, scope],
   ['clock', 'Sisa waktu pendaftaran', daysUntilDeadline(), 'Hari kalender (WIB)']
 ];
 $('metrics').innerHTML=metrics.map(([i,t,v,n])=>'<article class="metric"><i>'+icon(i)+'</i><label>'+t+'</label><strong>'+v.toLocaleString('id-ID')+'</strong><small>'+n+'</small></article>').join('');
 $('stamp').textContent=source;
 $('agencies').replaceChildren();
 for(const name of ['', ...names]){
   const active = selectedAgency === name;
   const label = name ? name + ' · ' + countText(totals[name]) : 'Semua instansi';
   const button = element('button',label,active?'chip on':'chip');
   if (name && (detailCounts[name] ?? 0) < totals[name]) {
     button.title = 'Rincian jabatan di aplikasi: ' + countText(detailCounts[name] ?? 0);
   }
   button.setAttribute('aria-pressed',active);
   button.onclick=()=>{selectedAgency=name;applyFilters();$('formasi').scrollIntoView()};
   $('agencies').append(button);
 }
}
const endpoint='https://api-rekrutmen.bkn.go.id/portal/api/spf';
const fmt=d=>new Date(d).toLocaleString('id-ID',{timeZone:'Asia/Jakarta',dateStyle:'medium',timeStyle:'short'})+' WIB';
const normalize=s=>String(s??'').toLocaleLowerCase('id').trim();
function read(key,fallback){try{return JSON.parse(localStorage.getItem(key))??fallback}catch{return fallback}}
function save(key,value){try{localStorage.setItem(key,JSON.stringify(value));return true}catch{return false}}
let snapshot=read('cpns2026.national.records.v4',null), watches=read('cpns2026.watch.v1',['Kementerian Kehutanan']);
function element(tag,txt,cls){const e=document.createElement(tag);e.textContent=txt;if(cls)e.className=cls;return e}
function addWatch(name){if(!watches.some(w=>normalize(w)===normalize(name)))watches.push(name);save('cpns2026.watch.v1',watches);render()}
let indexedRows, educationByRow, labelsByLevel, lastLevel;
function fillSelect(select, options, placeholder) {
 const previous=select.value;
 select.replaceChildren(new Option(placeholder,''));
 for(const label of options) select.add(new Option(label,label));
 select.value=options.includes(previous)?previous:'';
}
function indexEducation(rows) {
 if(rows!==indexedRows){
   indexedRows=rows;
   educationByRow=new Map();
   const parsed=new Map();
   for(const row of rows){
     if(!parsed.has(row.nama_pendidikan)) parsed.set(row.nama_pendidikan,qualifications(row.nama_pendidikan));
     educationByRow.set(row,parsed.get(row.nama_pendidikan));
   }
   labelsByLevel=new Map();
   for(const label of [...new Set([...parsed.values()].flat())].sort((a,b)=>a.localeCompare(b,'id'))){
     const level=educationLevel(label);
     if(!labelsByLevel.has(level)) labelsByLevel.set(level,[]);
     labelsByLevel.get(level).push(label);
   }
   const order=['SLTA sederajat','D1','D2','D3','D4','S1','S2','S3','Profesi dan spesialis','Kualifikasi lainnya'];
   fillSelect($('level'),order.filter(level=>labelsByLevel.has(level)),'Semua jenjang');
   fillSelect($('formation'),[...new Set(rows.map(r=>r.jenis_formasi).filter(Boolean))].sort(),'Semua jenis formasi');
   lastLevel=null;
 }
 const level=$('level').value;
 if(lastLevel!==level){
   fillSelect($('education'),labelsByLevel.get(level)||[],level?'Semua kualifikasi pada jenjang ini':'Pilih jenjang terlebih dahulu');
   $('education').disabled=!level;
   lastLevel=level;
 }
}
// Office locations from the Ministry of Forestry's BPKH and SIMLUH directories.
const bpkhCities = new Map([
 ['I','Medan'], ['II','Palembang'], ['III','Pontianak'], ['IV','Samarinda'],
 ['V','Banjarbaru'], ['VI','Manado'], ['VII','Makassar'], ['VIII','Denpasar'],
 ['IX','Ambon'], ['X','Jayapura'], ['XI','Yogyakarta'], ['XII','Tanjungpinang'],
 ['XIII','Pangkalpinang'], ['XIV','Kupang'], ['XV','Gorontalo'], ['XVI','Palu'],
 ['XVII','Manokwari'], ['XVIII','Banda Aceh'], ['XIX','Pekanbaru'],
 ['XX','Bandar Lampung'], ['XXI','Palangka Raya'], ['XXII','Kendari']
]);
const geography = (
 'Aceh|Sumatera Utara|Sumatera Barat|Riau|Kepulauan Riau|Jambi|Sumatera Selatan|Bengkulu|Lampung|Kepulauan Bangka Belitung|' +
 'Jakarta|Banten|Jawa Barat|Jawa Tengah|DI Yogyakarta|Jawa Timur|Bali|Nusa Tenggara Barat|Nusa Tenggara Timur|' +
 'Kalimantan Barat|Kalimantan Tengah|Kalimantan Selatan|Kalimantan Timur|Kalimantan Utara|' +
 'Sulawesi Utara|Gorontalo|Sulawesi Tengah|Sulawesi Barat|Sulawesi Selatan|Sulawesi Tenggara|Maluku|Maluku Utara|' +
 'Papua|Papua Barat|Papua Barat Daya|Papua Tengah|Papua Pegunungan|Papua Selatan|' +
 'Banda Aceh|Langsa|Lhokseumawe|Sabang|Subulussalam|Medan|Binjai|Tebing Tinggi|Pematangsiantar|Tanjungbalai|Sibolga|Padangsidimpuan|Gunungsitoli|' +
 'Padang|Bukittinggi|Padang Panjang|Payakumbuh|Pariaman|Sawahlunto|Solok|Pekanbaru|Dumai|Batam|Tanjungpinang|Sungai Penuh|' +
 'Palembang|Prabumulih|Lubuklinggau|Pagar Alam|Pangkalpinang|Bandar Lampung|Metro|Serang|Cilegon|Tangerang|Tangerang Selatan|' +
 'Bogor|Bekasi|Depok|Bandung|Cimahi|Sukabumi|Cirebon|Tasikmalaya|Banjar|Semarang|Surakarta|Salatiga|Magelang|Pekalongan|Tegal|Yogyakarta|' +
 'Surabaya|Malang|Batu|Blitar|Kediri|Madiun|Mojokerto|Pasuruan|Probolinggo|Denpasar|Mataram|Bima|Kupang|' +
 'Pontianak|Singkawang|Palangka Raya|Banjarmasin|Banjarbaru|Samarinda|Balikpapan|Bontang|Tarakan|' +
 'Manado|Bitung|Tomohon|Kotamobagu|Palu|Mamuju|Makassar|Parepare|Palopo|Kendari|Baubau|Ambon|Tual|Ternate|Tidore Kepulauan|Jayapura|Sorong|Manokwari|' +
 'Penajam Paser Utara|Halmahera Utara|Pemalang|Cianjur|Kendal|Kepulauan Sangihe|Mahakam Ulu|Malinau|Kepulauan Siau Tagulandang Biaro|' +
 'Ciamis|Garut|Sumedang|Subang|Karawang|Purwakarta|Indramayu|Majalengka|Kuningan|Pangandaran|Banyumas|Cilacap|Purworejo|Wonosobo|Jepara|Kudus|Pati|Demak|Grobogan|Blora|Rembang|Batang|Brebes|Boyolali|Klaten|Sukoharjo|Wonogiri|Karanganyar|Sragen|Temanggung|Purbalingga|Banjarnegara|Kebumen|' +
 'Sleman|Bantul|Kulon Progo|Gunungkidul|Sidoarjo|Gresik|Jombang|Nganjuk|Ngawi|Magetan|Ponorogo|Pacitan|Tulungagung|Trenggalek|Lumajang|Jember|Banyuwangi|Bondowoso|Situbondo|Bojonegoro|Lamongan|Tuban|Bangkalan|Sampang|Pamekasan|Sumenep'
).split('|').sort((a,b)=>b.length-a.length);
const jakartaAlias = /\b(?:dki\s+jakarta|daerah khusus jakarta|jakarta(?:\s+(?:barat|timur|pusat|selatan|utara))?)\b/i;
function placeNames(value) {
 const label = value.trim().replace(/\s+/g, ' ');
 if (jakartaAlias.test(label)) return ['Jakarta'];
 const lower = label.toLowerCase().replace(/\s+\d+$/, '');
 const location = geography.find(name => {
   const candidate = name.toLowerCase();
   return lower === candidate || lower.endsWith(' ' + candidate);
 });
 return location ? [location] : [];
}
function placement(row) {
 const parts = String(row.lokasi_formasi ?? '').split('|').map(part => part.trim()).filter(Boolean);
 const departments = parts.slice(1);
 const office = departments.findLast(part => /^(?:balai|kantor|kppg|bpk perwakilan|upt\b|loka\b|polres|polda)\b/i.test(part))
   ?? departments.findLast(part => !/^(?:subbagian|subbidang|seksi|bagian|bidang)\b/i.test(part))
   ?? departments.at(-1)
   ?? (/^(?:balai|kantor|kejaksaan|badan|kementerian|direktorat|ptp|pddi|cht)\b/i.test(parts[0] ?? '') ? parts[0] : '');
 const basin = office.match(/^Balai Pengelolaan Daerah Aliran Sungai (.+)$/i);
 if (basin && /^Citarum Ciliwung$/i.test(basin[1])) {
   return { locations: ['Bogor','Jawa Barat'], unit: 'BPDAS Citarum Ciliwung' };
 }
 const bpkh = office.match(/^(?:Balai Pemantapan Kawasan Hutan(?: dan Tata Lingkungan)?|BPKH) Wilayah ([IVX]+)$/i);
 if (bpkh) {
   const region = bpkh[1].toUpperCase();
   return { locations: [bpkhCities.get(region)].filter(Boolean), unit: 'BPKH Wilayah ' + region };
 }
 return {
   locations: placeNames(office || parts.at(-1) || ''),
   unit: basin ? 'BPDAS ' + basin[1] : office
 };
}
const sortedOptions = values => [...new Set(values.filter(Boolean))].sort((a,b)=>a.localeCompare(b,'id'));
let placementByRow = new Map();
let placementRows;
function updatePlacementFilters(rows, requestedPlace) {
 if (placementRows !== rows) {
   placementRows = rows;
   placementByRow = new Map(rows.map(row => [row, placement(row)]));
 }
 const scoped = rows.filter(row => !selectedAgency || row.instansi === selectedAgency);
 const locations = sortedOptions(scoped.flatMap(row => placementByRow.get(row).locations));
 const place = $('place');
 fillSelect(place, locations, 'Semua kota atau provinsi');
 if (requestedPlace !== undefined) {
   const direct = locations.find(name => normalize(name) === normalize(requestedPlace));
   const translated = placeNames(requestedPlace).find(name => locations.includes(name));
   place.value = direct ?? translated ?? '';
 }
 const selectedPlace = place.value;
 const filterPlace = row => !selectedPlace || placementByRow.get(row).locations.includes(selectedPlace);
 const units = sortedOptions(scoped.filter(filterPlace).map(row => placementByRow.get(row).unit));
 fillSelect($('unit'), units, 'Semua unit kerja');
 $('unit').disabled = !units.length;
 return filterPlace;
}
function render(){
 const q=normalize($('query').value);
 if(!snapshot) return;
 const rows=snapshot.rows;
 const detailCounts = Object.create(null);
 for (const row of rows) detailCounts[row.instansi] = (detailCounts[row.instansi] ?? 0) + 1;
 const totals = snapshot.portalCounts ?? portalTotals;
 const names = [...new Set([...Object.keys(totals), ...Object.keys(detailCounts)])].sort((a,b)=>a.localeCompare(b,'id'));
 if (selectedAgency && !names.includes(selectedAgency)) selectedAgency = '';
 const source = 'Rekap SSCASN · ' + fmt(snapshot.portalCounts ? snapshot.time : verifiedTime);
 displayDirectory(totals, detailCounts, source);
 indexEducation(rows);
 fillSelect($('agency'), names, 'Semua instansi');
 $('agency').value=selectedAgency;
 const matchesLocation = updatePlacementFilters(rows);
 const unit = $('unit').value;
 const selected=$('education').value, level=$('level').value, formation=$('formation').value;
 const scopedDetails = selectedAgency ? detailCounts[selectedAgency] ?? 0 : rows.length;
 const scopedTotal = selectedAgency ? totals[selectedAgency] ?? scopedDetails : Object.values(totals).reduce((sum, count)=>sum + count, 0);
 const incomplete = scopedTotal > scopedDetails;
 $('educationNote').textContent = incomplete
   ? (selectedAgency || 'Semua instansi') + ' · ' + countText(scopedDetails) + ' entri dengan rincian di aplikasi dari ' + countText(scopedTotal) + ' entri di SSCASN.'
   : 'Cakupan: ' + (selectedAgency || 'Semua instansi') + '. Pilih pendidikan sesuai ijazah.';
 if (rows.some(row => row.instansi === 'Kementerian Kesehatan' && !row.jenis_formasi)
   && (!selectedAgency || selectedAgency === 'Kementerian Kesehatan')) {
   $('educationNote').textContent += ' Data Kemenkes berasal dari portal resmi Kemenkes dan tidak memuat jenis formasi.';
 }
 $('resultsTitle').textContent=level?'Jabatan sesuai pendidikan':'Daftar jabatan';
 const groups = new Map();
 let entries=0, positions=0;
 const jobTotals=new Map();
 for(const row of rows){
   if(selectedAgency && row.instansi!==selectedAgency) continue;
   if (!matchesLocation(row) || (unit && placementByRow.get(row).unit !== unit)) continue;
   if(formation && row.jenis_formasi!==formation) continue;
   if(level && !educationByRow.get(row).some(label=>educationLevel(label)===level)) continue;
   if(selected && !matchedQualification(educationByRow.get(row),selected)) continue;
   if(q && !normalize([row.instansi,row.nama_jabatan,row.nama_pendidikan,row.lokasi_formasi].join(' ')).includes(q)) continue;
   const key=normalize(row.nama_jabatan);
   if(!groups.has(key)) groups.set(key,[]);
   groups.get(key).push(row);
   entries++;
   const needed=Number(row.jumlah)||0;
   positions+=needed;
   jobTotals.set(key,(jobTotals.get(key)||0)+needed);
 }
 $('count').textContent=groups.size.toLocaleString('id-ID')+' jabatan · '+entries.toLocaleString('id-ID')+' entri · '+positions.toLocaleString('id-ID')+' kebutuhan';
 $('rows').replaceChildren();
 if (incomplete) {
   const official = element('a', 'Buka daftar formasi SSCASN');
   official.href = 'https://sscasn.bkn.go.id/daftar-formasi/';
   official.target = '_blank';
   official.rel = 'noopener';
   $('rows').append(official);
 }
 if (!entries) $('rows').append(element('p', incomplete
   ? 'Rincian yang cocok belum tersedia di aplikasi. Lihat daftar resmi untuk memeriksa formasi instansi ini.'
   : 'Tidak ada formasi yang cocok dengan pendidikan, instansi, dan kata pencarian ini.', 'empty'));
 for(const key of [...groups.keys()].sort((a,b)=>($('sort').value==='jumlah' ? jobTotals.get(b)-jobTotals.get(a) : 0)||a.localeCompare(b,'id'))){
   const group=groups.get(key), details=element('details','','job');
   const summary=element('summary',group[0].nama_jabatan);
   summary.append(element('small',new Set(group.map(r=>r.instansi)).size+' instansi · '+group.length.toLocaleString('id-ID')+' entri'));
   details.append(summary);
   details.ontoggle=()=>{
     if(!details.open || details.children.length>1) return;
     let offset=0;
     const more=element('button','Tampilkan penempatan berikutnya','chip');
     function show(){
       for(const r of group.slice(offset,offset+30)){
         const item=element('article','','row');
         item.append(element('strong',r.instansi),element('p',r.lokasi_formasi),element('small',[r.jenis_formasi,'Kebutuhan: '+r.jumlah].filter(Boolean).join(' · ')),element('small',selected?'Kualifikasi yang cocok: '+matchedQualification(educationByRow.get(r),selected):level?educationByRow.get(r).filter(label=>educationLevel(label)===level).join(' | '):r.nama_pendidikan));
         const { unit, locations } = placementByRow.get(r);
         if (locations.length) item.append(element('small', 'Kota/provinsi: ' + locations.join(', ')));
         if (unit) item.append(element('small', 'Unit kerja: ' + unit));
         if (announcementSources[r.instansi]) {
           const link = element('a', 'Pengumuman resmi instansi');
           link.href = announcementSources[r.instansi];
           link.target = '_blank';
           link.rel = 'noopener';
           item.append(link);
         }
         const watch=element('button',watches.some(w=>normalize(w)===normalize(r.instansi))?'Dipantau':'Pantau instansi');
         watch.onclick=()=>addWatch(r.instansi);item.append(watch);details.append(item);
       }
       offset+=30;
       if(offset<group.length) details.append(more); else more.remove();
     }
     more.onclick=show;show();
   };
   $('rows').append(details);
 }
 $('watches').replaceChildren();
 for(const w of watches){const box=element('div','','watch'),desc=element('div','');const name=names.find(name=>normalize(name)===normalize(w));const n=name?(totals[name]??detailCounts[name]):0;desc.append(element('strong',w),element('small',n?n.toLocaleString('id-ID')+' entri tercatat':'Belum ditemukan dalam salinan'));const b=element('button','×');b.setAttribute('aria-label','Hapus pantauan '+w);b.onclick=()=>{watches=watches.filter(x=>x!==w);save('cpns2026.watch.v1',watches);render()};box.append(desc,b);$('watches').append(box)}
}
function accept(data, origin, live = false) {
 if (data?.error !== false || !Array.isArray(data.data)) throw Error('Format data tidak sesuai.');
 const nationalRows = data.data.filter(row =>
   /^seleksi casn nasional 2026$/i.test(String(row?.nama_event).trim()));
 const portalCounts = Object.create(null);
 if (live) {
   for (const row of nationalRows) {
     const agency = row.instansi?.trim();
     if (!agency) throw Error('Nama instansi SSCASN tidak lengkap.');
     portalCounts[agency] = (portalCounts[agency] ?? 0) + 1;
   }
 }
 const rows = nationalRows
   .filter(row => /\b(?:cpns|pns)\b/i.test(String(row.jenis_pengadaan)))
   .map(({instansi, nama_jabatan, nama_pendidikan, lokasi_formasi, jumlah, jenis_formasi}) =>
     ({instansi: instansi?.trim(), nama_jabatan, nama_pendidikan, lokasi_formasi, jumlah, jenis_formasi}));
 if (!rows.length || rows.some(row => !row.instansi?.trim() || !row.nama_jabatan?.trim())) {
   throw Error('Data CPNS 2026 tidak lengkap.');
 }
 const rowKeys = records => records.map(row => JSON.stringify([
   row.instansi, row.nama_jabatan, row.nama_pendidikan, row.lokasi_formasi,
   String(row.jumlah), row.jenis_formasi
 ])).sort();
 const previousKeys = snapshot && rows.length === snapshot.rows.length ? rowKeys(snapshot.rows) : [];
 const changed = !snapshot || rows.length !== snapshot.rows.length
   || rowKeys(rows).some((key, index) => key !== previousKeys[index]);
 const currentRows = changed ? rows : snapshot.rows;
 snapshot = { rows: currentRows, time: Date.now(), origin, portalCounts: live ? portalCounts : null };
 const stored = save('cpns2026.national.records.v4', snapshot);
 const result = live
   ? (changed ? 'Formasi diperbarui dari SSCASN' : 'Formasi SSCASN belum berubah')
   : origin;
 $('status').textContent = result + ' · ' + rows.length.toLocaleString('id-ID') + ' entri CPNS 2026.'
   + (stored ? '' : ' Data tersedia selama halaman terbuka.');
 render();
}
const refreshInterval = 5 * 60 * 1000;
let lastAttempt = 0;
let checking=false;
async function refresh(){if(checking)return;checking=true;lastAttempt=Date.now();$('refresh').disabled=true;$('status').textContent='Memeriksa layanan formasi SSCASN…';try{
 const res=await fetch(endpoint,{signal:AbortSignal.timeout(15000),credentials:'omit',cache:'no-store'});if(!res.ok)throw Error();accept(await res.json(),'Data SSCASN terverifikasi', true)
 }catch{
   $('status').textContent = 'Sinkronisasi langsung dengan SSCASN gagal.'
     + (snapshot ? ' Menampilkan rekap terakhir dan rincian yang tersedia.' : ' Coba lagi melalui tombol Perbarui data.');
 }
 finally{$('checked').textContent='Percobaan sinkronisasi terakhir · '+fmt(Date.now());checking=false;$('refresh').disabled=false}}
$('watchForm').onsubmit=e=>{e.preventDefault();const w=$('watchInput').value.trim();if(w)addWatch(w);$('watchInput').value=''};
const routeFields={jurusan:'education',jenis:'formation',jenjang:'level',q:'query',lokasi:'place',unit:'unit',sort:'sort'};
function applyFilters(){
 render();
 const params=new URLSearchParams();
 for(const [key,id] of Object.entries(routeFields)){
   const value=$(id).value;
   if(value && !(key==='sort' && value==='nama')) params.set(key,value);
 }
 if(selectedAgency) params.set('instansi',selectedAgency);
 history.replaceState(null,'','#/formasi'+(params.size?'?'+params:''));
}
function restoreFilters(){
 if(!snapshot || !/^#\/formasi(?:\?|$)/.test(location.hash)) return;
 const params=new URLSearchParams(location.hash.split('?')[1]||'');
 indexEducation(snapshot.rows);
 const major=(params.get('jurusan')||'').trim().toUpperCase();
 $('level').value=major?educationLevel(major):(params.get('jenjang')||'');
 indexEducation(snapshot.rows);
 if(major && !Array.from($('education').options).some(o=>o.value===major)){
   $('education').add(new Option(major,major));
 }
 $('education').value=major;
 $('formation').value=(params.get('jenis')||'').toUpperCase();
 selectedAgency=params.get('instansi')||'';
 $('place').value = '';
 $('unit').value = '';
 updatePlacementFilters(snapshot.rows, params.get('lokasi') || '');
 $('unit').value = params.get('unit') || '';
 $('query').value=params.get('q')||'';
 $('sort').value=params.get('sort')==='jumlah'?'jumlah':'nama';
 render();
 $('formasi').scrollIntoView();
}
for(const id of ['formation','level','education','sort','unit']) $(id).onchange=applyFilters;
$('agency').onchange=()=>{selectedAgency=$('agency').value;applyFilters()};
$('clearFilters').onclick=()=>{history.replaceState(null,'','#/formasi');restoreFilters()};
$('query').oninput=applyFilters;
$('place').onchange=()=>{
 $('unit').value = '';
 applyFilters();
};
window.addEventListener('hashchange',restoreFilters);
$('refresh').onclick=refresh;
$('file').onchange=async e=>{const f=e.target.files[0];if(!f)return;try{accept(JSON.parse(await f.text()),'Salinan yang diimpor')}catch{$('status').textContent='Impor gagal. Pilih JSON daftar formasi dari SSCASN.'}e.target.value=''};
function refreshIfDue() {
 if (!document.hidden && Date.now() - lastAttempt >= refreshInterval) refresh();
}
document.addEventListener('visibilitychange', refreshIfDue);
window.addEventListener('pageshow', refreshIfDue);
window.addEventListener('online', () => { if (!document.hidden) refresh(); });
if(!snapshot || snapshot.time < verifiedTime) {
 snapshot=null;
 try {
   const response=await fetch('./nasional-2026.json?v=17165');
   if(!response.ok) throw Error();
   const {values,rows}=await response.json();
   const fields=Object.keys(values);
   snapshot={time:verifiedTime,origin:'Salinan SSCASN dan pengumuman resmi instansi',rows:rows.map(entry=>{
     const row={jumlah:entry[fields.length]};
     fields.forEach((field,index)=>row[field]=values[field][entry[index]]);
     return row;
   })};
 }catch{ $('status').textContent='Salinan nasional belum dapat dimuat.'; }
}
render();
restoreFilters();
refresh();
setInterval(refreshIfDue, 15000);
