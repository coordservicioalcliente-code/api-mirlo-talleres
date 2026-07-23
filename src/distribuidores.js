const SPREADSHEET_ID =
  process.env.DISTRIBUIDORES_SHEET_ID || '1g9aPk14YJxrykDDy1ozTEiFYQrKVKz9tzMpYFG2I90Q';
const SHEET_NAME = process.env.DISTRIBUIDORES_SHEET_NAME || '';
const CACHE_TTL_MS = Number(process.env.CACHE_TTL_MS || 6 * 60 * 60 * 1000);

let cache = { data: null, expiresAt: 0 };

function parseGvizJson(text) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end < 0) throw new Error('Respuesta gviz inválida');
  return JSON.parse(text.slice(start, end + 1));
}

function cellValue(cell) {
  if (!cell || cell.v === null || cell.v === undefined) return '';
  return String(cell.v).trim();
}

function mapRow(row) {
  const c = row.c || [];
  return {
    pais: cellValue(c[0]),
    departamento: cellValue(c[1]),
    ciudad: cellValue(c[2]),
    nombre: cellValue(c[3]),
    direccion: cellValue(c[4]),
    telefono: cellValue(c[5]),
    horario: cellValue(c[6]),
    tipo: cellValue(c[7]),
    activo: cellValue(c[8])
  };
}

async function fetchFromSheets() {
  let url = `https://docs.google.com/spreadsheets/d/${SPREADSHEET_ID}/gviz/tq?tqx=out:json`;
  if (SHEET_NAME) url += `&sheet=${encodeURIComponent(SHEET_NAME)}`;

  const resp = await fetch(url, {
    headers: { 'User-Agent': 'API-Distribuidores/1.0' }
  });
  if (!resp.ok) throw new Error(`No se pudo leer Sheet (HTTP ${resp.status})`);

  const raw = await resp.text();
  const json = parseGvizJson(raw);
  if (json.status === 'error') {
    throw new Error(json.errors?.[0]?.detailed_message || 'Error Sheet');
  }

  return (json.table?.rows || [])
    .slice(1)
    .map(mapRow)
    .filter((r) => r.nombre && r.ciudad);
}

async function getDistribuidores({ force = false } = {}) {
  const now = Date.now();
  if (!force && cache.data && cache.expiresAt > now) {
    return { items: cache.data, fromCache: true, count: cache.data.length };
  }
  const items = await fetchFromSheets();
  cache = { data: items, expiresAt: now + CACHE_TTL_MS };
  return { items, fromCache: false, count: items.length };
}

function normalizar(texto) {
  return String(texto || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function filtrarDistribuidores(items, params) {
  let lista = items.filter((r) => normalizar(r.activo) === 'si');

  const pais = normalizar(params.pais);
  const ciudad = normalizar(params.ciudad);
  const q = normalizar(params.q || params.nombre);

  if (pais) lista = lista.filter((r) => normalizar(r.pais) === pais);
  if (ciudad) {
    lista = lista.filter((r) => normalizar(r.ciudad).includes(ciudad));
  }
  if (q) {
    lista = lista.filter((r) =>
      normalizar(`${r.nombre} ${r.ciudad} ${r.direccion}`).includes(q)
    );
  }

  const limite = Math.min(Number(params.limite || 20), 50);
  return lista.slice(0, limite);
}

module.exports = { getDistribuidores, filtrarDistribuidores, SPREADSHEET_ID };
