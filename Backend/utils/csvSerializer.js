const FORMULA_LEAD_RE = /^\s*[=+\-@]/;
const CONTROL_LEAD_RE = /^[\t\r\n]/;
const NEEDS_QUOTE_RE = /[",\r\n]/;

function formatStringCell(val) {
  let s = val == null ? '' : String(val);
  if (FORMULA_LEAD_RE.test(s) || CONTROL_LEAD_RE.test(s)) {
    s = `'${s}`;
  }
  if (NEEDS_QUOTE_RE.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function formatNumberCell(val) {
  if (val == null || val === '') return '';
  const n = Number(val);
  return Number.isFinite(n) ? String(n) : '';
}

function validateCsvColumns(columns) {
  if (!Array.isArray(columns) || columns.length === 0) {
    throw new TypeError('CSV columns must be a non-empty array');
  }
  for (const col of columns) {
    if (!col || typeof col.key !== 'string' || typeof col.header !== 'string') {
      throw new TypeError('Each CSV column requires string header and key');
    }
    if (col.type !== 'string' && col.type !== 'number') {
      throw new TypeError(`Invalid CSV column type for "${col.key}": ${col.type}`);
    }
  }
}

function serializeCsvHeader(columns) {
  validateCsvColumns(columns);
  return columns.map((col) => formatStringCell(col.header)).join(',');
}

function serializeCsvChunk(columns, rows = []) {
  validateCsvColumns(columns);
  if (!Array.isArray(rows) || rows.length === 0) return '';
  return rows
    .map((row) =>
      columns
        .map((col) => {
          const val = row ? row[col.key] : undefined;
          return col.type === 'number' ? formatNumberCell(val) : formatStringCell(val);
        })
        .join(',')
    )
    .join('\r\n');
}

function serializeCsv(columns, rows = []) {
  const headerLine = serializeCsvHeader(columns);
  const body = serializeCsvChunk(columns, rows);
  return body ? `\uFEFF${headerLine}\r\n${body}` : `\uFEFF${headerLine}`;
}

module.exports = {
  serializeCsv,
  serializeCsvHeader,
  serializeCsvChunk,
  validateCsvColumns,
  formatStringCell,
  formatNumberCell,
};
