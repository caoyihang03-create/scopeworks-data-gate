/**
 * Deterministic CSV migration gate. No external dependencies.
 */
export function parseCsv(input) {
  if (typeof input !== 'string') throw new TypeError('CSV must be a string');
  const source = input.replace(/^\uFEFF/, '');
  if (!source) throw new Error('Empty CSV');
  const rows = [];
  let row = [], field = '', state = 'start';
  const pushField = () => { row.push(field); field = ''; state = 'start'; };
  const pushRow = () => { pushField(); rows.push(row); row = []; };
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (state === 'quoted') {
      if (c === '"') {
        if (source[i + 1] === '"') { field += '"'; i++; }
        else state = 'closed';
      } else field += c;
      continue;
    }
    if (c === ',') { pushField(); continue; }
    if (c === '\r' || c === '\n') {
      if (c === '\r' && source[i + 1] === '\n') i++;
      pushRow(); continue;
    }
    if (state === 'closed') throw new Error('Unexpected character after quoted field, record ' + (rows.length + 1));
    if (c === '"') {
      if (state !== 'start') throw new Error('Unexpected quote, record ' + (rows.length + 1));
      state = 'quoted';
    } else { state = 'plain'; field += c; }
  }
  if (state === 'quoted') throw new Error('Unclosed quoted field, record ' + (rows.length + 1));
  if (row.length || state !== 'start') pushRow();
  const headers = rows.shift();
  if (!headers || headers.some(h => !h.trim())) throw new Error('Empty CSV header');
  if (new Set(headers).size !== headers.length) throw new Error('Duplicate CSV headers');
  return { headers, rows };
}
const csvField = value => {
  const s = String(value);
  return /[",\r\n]/.test(s) ? '"' + s.replaceAll('"','""') + '"' : s;
};
export const encodeCsv = (headers, rows) =>
  [headers, ...rows].map(row => row.map(csvField).join(',')).join('\r\n') + '\r\n';
const types = new Set(['text','email','integer','date','enum']);
export function validateSchema(schema, headers) {
  if (!schema || !Array.isArray(schema.fields) || !schema.fields.length) throw new Error('schema.fields must be a non-empty array');
  if (typeof schema.key !== 'string') throw new Error('schema.key must name an output field');
  const names = new Set();
  for (const f of schema.fields) {
    if (!f || typeof f.name !== 'string' || !f.name.trim() || typeof f.source !== 'string' ||
      !headers.includes(f.source) || !types.has(f.type) || names.has(f.name)) throw new Error('Invalid, missing-source or duplicate schema field');
    if (/^[\s\uFEFF]*[=+\-@\t\r\n]/.test(f.name) || /^[\t\r\n]/.test(f.name)) throw new Error('Unsafe output header: ' + f.name);
    if (f.required !== undefined && typeof f.required !== 'boolean') throw new Error('required must be boolean');
    if (f.type === 'enum' && (!Array.isArray(f.values) || !f.values.length || f.values.some(x => typeof x !== 'string'))) throw new Error('enum requires string values');
    names.add(f.name);
  }
  if (!names.has(schema.key) || !schema.fields.find(f => f.name === schema.key).required) throw new Error('schema.key must be a required output field');
}
function normalize(raw, f) {
  const value = raw.trim();
  if (!value) return f.required ? { error: 'required' } : { value: '' };
  if (f.type === 'email') {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return { error:'invalid_email' };
    const at = value.lastIndexOf('@');
    return { value:value.slice(0, at+1) + value.slice(at+1).toLowerCase() };
  }
  if (f.type === 'integer') {
    if (!/^[+-]?\d+$/.test(value)) return { error:'invalid_integer' };
    return { value: BigInt(value).toString() };
  }
  if (f.type === 'date') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return { error:'invalid_date' };
    const d = new Date(value+'T00:00:00Z');
    if (!Number.isFinite(d.valueOf()) || d.toISOString().slice(0,10) !== value) return { error:'invalid_date' };
  }
  if (f.type === 'enum' && !f.values.includes(value)) return { error:'not_in_enum' };
  return { value };
}
// CSV quoting alone cannot stop spreadsheet evaluation. Prefix suspicious cells.
export const spreadsheetSafe = value => /^[\s\uFEFF]*[=+\-@]/.test(value) || /^[\t\r\n]/.test(value) ? "'" + value : value;
export function gateCsv(input, schema, { spreadsheet = true } = {}) {
  const {headers, rows} = parseCsv(input);
  validateSchema(schema, headers);
  const fields = schema.fields;
  const indexes = fields.map(f => headers.indexOf(f.source));
  const keyIndex = fields.findIndex(f => f.name === schema.key);
  const keys = new Map();
  const records = rows.map((row, index) => {
    const record = { record: index + 2, values: [], issues: [] };
    if (row.length !== headers.length) {
      record.issues.push({ code: 'column_count', expected: headers.length, actual: row.length });
      return record;
    }
    fields.forEach((f, i) => {
      const x = normalize(row[indexes[i]], f);
      record.values[i] = x.value ?? '';
      if (x.error) record.issues.push({ field:f.name, code:x.error });
    });
    const key = record.values[keyIndex];
    if (key) {
      if (!keys.has(key)) keys.set(key, []);
      keys.get(key).push(record);
    }
    return record;
  });
  for (const duplicates of keys.values()) if (duplicates.length > 1) {
    const recordNumbers = duplicates.map(r => r.record);
    for (const r of duplicates) r.issues.push({field:schema.key,code:'duplicate_key',records:recordNumbers});
  }
  // Check the final serialized keys as well: spreadsheet escaping can otherwise
  // collapse distinct source keys (for example "=a" and "'=a").
  if (spreadsheet && fields[keyIndex].type !== 'integer') {
    const outputKeys = new Map();
    for (const r of records.filter(r => !r.issues.length)) {
      const key = spreadsheetSafe(r.values[keyIndex]);
      if (!outputKeys.has(key)) outputKeys.set(key, []);
      outputKeys.get(key).push(r);
    }
    for (const group of outputKeys.values()) if (group.length > 1) {
      const recordNumbers = group.map(r=>r.record);
      for (const r of group) r.issues.push({field:schema.key,code:'serialized_key_collision',records:recordNumbers});
    }
  }
  const accepted = records.filter(r => !r.issues.length);
  const rejected = records.filter(r => r.issues.length);
  let spreadsheetEscaped = 0;
  const outputRows = accepted.map(r => r.values.map((v, i) => {
    // Normalized integers are digits with optional minus, never general formulas.
    if (!spreadsheet || fields[i].type === 'integer') return v;
    const safe = spreadsheetSafe(v);
    if (safe !== v) spreadsheetEscaped++;
    return safe;
  }));
  const report = {
    recordsRead:rows.length, accepted:accepted.length, rejected:rejected.length,
    spreadsheetEscaped, reconciled:rows.length === accepted.length + rejected.length,
    // Deliberately no raw row values or PII in validation reports.
    rejectedRecords: rejected.map(({record, issues}) => ({record,issues}))
  };
  return {csv:encodeCsv(fields.map(f=>f.name), outputRows), report};
}
