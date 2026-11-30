// SSCASN separates alternatives with a pipe or slash outside parentheses.
export function qualifications(raw) {
  const values = [];
  let depth = 0, part = '';
  const source = String(raw ?? '');
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (ch === '(') depth++;
    if (ch === ')') depth = Math.max(0, depth - 1);
    if (!depth && (ch === '|' || (ch === '/' && /^\s*(?:[SD]\s*-?\s*(?:[1234]|IV|III|II|I)\b|SMA\b|SLTA\b|SMU\b|SMK\b|MA\b|SUPM\b|PROFESI\b|DOKTER\b|MADRASAH\b)/i.test(source.slice(i+1))))) {
      values.push(part);
      part = '';
    } else {
      part += ch;
    }
  }
  values.push(part);
  return values.map(value => value.trim().replace(/\s+/g, ' ').toUpperCase()).filter(Boolean);
}

export function matchedQualification(options, selected) {
  if (options.includes(selected)) return selected;
  const level = selected.split(' ')[0];
  const general = level + ' SEMUA JURUSAN';
  return options.includes(general) ? general : '';
}

export function educationLevel(label) {
  if (/^(?:SMA|SLTA|SMU|SMK|MA|MAK|SUPM|MADRASAH ALIYAH)\b/.test(label)) return 'SLTA sederajat';
  const academic = label.match(/^([SD])\s*-?\s*(IV|III|II|I|[1-4])\b/);
  if (academic) {
    const number = ({I:1,II:2,III:3,IV:4})[academic[2]] || academic[2];
    return academic[1]+number;
  }
  if (/^(?:PROFESI|DOKTER)\b/.test(label)) return 'Profesi dan spesialis';
  return 'Kualifikasi lainnya';
}
