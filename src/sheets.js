const SPREADSHEET_ID = process.env.SPREADSHEET_ID || '17KMlD7HLltZwwMq1CqfntpSODmiyP2xHFWcmwT3nGZY';
const SHEET_NAME = process.env.SHEET_NAME || 'csa';
const CACHE_TTL_MS = Number(process.env.CACHE_TTL_MS || 6 * 60 * 60 * 1000);

let cache = { data: null, expiresAt: 0 };

function parseNumber(value) {
  if (value === null || value === undefined || value === '') return NaN;
  return parseFloat(String(value).replace(',', '.'));
}

function parseGvizJson(text) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end < 0) throw new Error('Respuesta gviz inválida');
  return JSON.parse(text.slice(start, end + 1));
}

function cellValue(cell) {
  if (!cell) return '';
  if (cell.v === null || cell.v === undefined) return '';
  return cell.v;
}

function mapRow(row) {
  const c = row.c || [];
  return {
    pais: String(cellValue(c[0]) || '').trim(),
    tipo: cellValue(c[1]),
    estado: cellValue(c[2]),
    ciudad: cellValue(c[3]),
    nombre: cellValue(c[4]),
    direccion: cellValue(c[5]),
    lineas: cellValue(c[6]),
    lat: parseNumber(cellValue(c[7])),
    lng: parseNumber(cellValue(c[8])),
    cp: cellValue(c[9]),
    recolecciones: cellValue(c[10]),
    descuento: cellValue(c[11]),
    contacto: cellValue(c[12]),
    responsable: cellValue(c[13]),
    nit: cellValue(c[14]),
    horario: cellValue(c[15])
  };
}

async function fetchFromSheets() {
  const url =
    `https://docs.google.com/spreadsheets/d/${SPREADSHEET_ID}/gviz/tq` +
    `?tqx=out:json&sheet=${encodeURIComponent(SHEET_NAME)}`;

  const resp = await fetch(url, {
    headers: { 'User-Agent': 'API-Consulta-Talleres/1.0' }
  });

  if (!resp.ok) {
    throw new Error(`No se pudo leer Google Sheets (HTTP ${resp.status}). Verifica que la hoja esté compartida como "Cualquiera con el enlace".`);
  }

  const raw = await resp.text();
  const json = parseGvizJson(raw);

  if (json.status === 'error') {
    throw new Error(json.errors?.[0]?.detailed_message || 'Error al consultar la hoja');
  }

  const rows = (json.table?.rows || []).slice(1);
  return rows
    .map(mapRow)
    .filter((t) => t.nombre && !Number.isNaN(t.lat) && !Number.isNaN(t.lng));
}

async function getTalleres({ force = false } = {}) {
  const now = Date.now();
  if (!force && cache.data && cache.expiresAt > now) {
    return { talleres: cache.data, fromCache: true, count: cache.data.length };
  }

  const talleres = await fetchFromSheets();
  cache = { data: talleres, expiresAt: now + CACHE_TTL_MS };
  return { talleres, fromCache: false, count: talleres.length };
}

function invalidarCache() {
  cache = { data: null, expiresAt: 0 };
}

module.exports = { getTalleres, invalidarCache, SPREADSHEET_ID, SHEET_NAME };
