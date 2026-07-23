require('dotenv').config();

const express = require('express');
const cors = require('cors');
const { getTalleres, invalidarCache, SPREADSHEET_ID, SHEET_NAME } = require('./sheets');
const {
  consultarTalleresCercanos,
  filtrarTalleres,
  RADIO_KM,
  TIEMPO_MIN_RECOLECCION
} = require('./search');
const {
  getDistribuidores,
  filtrarDistribuidores
} = require('./distribuidores');

const app = express();
const PORT = Number(process.env.PORT || 3080);
const API_KEY = (process.env.API_KEY || '').trim();

app.use(cors());
app.use(express.json());

app.use((req, _res, next) => {
  const started = Date.now();
  resOnFinish(req, () => {
    console.log(`[${new Date().toISOString()}] ${req.method} ${req.originalUrl} ${Date.now() - started}ms`);
  });
  console.log(`[${new Date().toISOString()}] → ${req.method} ${req.originalUrl}`);
  next();
});

function resOnFinish(req, fn) {
  const res = req.res;
  if (!res) return;
  res.on('finish', fn);
}

function requireApiKey(req, res, next) {
  if (!API_KEY) return next();
  const key = req.header('x-api-key') || req.query.api_key;
  if (key !== API_KEY) {
    return res.status(401).json({ ok: false, error: 'API key inválida o ausente. Usa header x-api-key.' });
  }
  return next();
}

async function handleConsultar(req, res) {
  try {
    const { talleres } = await getTalleres();
    const result = await consultarTalleresCercanos(talleres, req.query);
    // Siempre 200: Mirlo trata 400/500 como "fallo de herramienta"
    return res.status(200).json(result);
  } catch (e) {
    return res.status(200).json({ ok: false, error: e.message });
  }
}

app.get('/', requireApiKey, async (req, res) => {
  // Si Mirlo pega a la URL base con parámetros, igual consultamos
  if (req.query.pais || req.query.ciudad || req.query.direccion || req.query.cp) {
    return handleConsultar(req, res);
  }

  return res.json({
    ok: true,
    nombre: 'API Consulta Talleres',
    version: '1.0.1',
    endpoints: {
      health: 'GET /health',
      consultar: 'GET /consultar?pais=&ciudad=&direccion=',
      donde_comprar: 'GET /donde-comprar?pais=&ciudad=',
      distribuidores: 'GET /distribuidores?pais=&ciudad='
    },
    criterio_recoleccion: {
      radio_km: RADIO_KM,
      tiempo_minimo_minutos: TIEMPO_MIN_RECOLECCION
    },
    fuente: { spreadsheet_id: SPREADSHEET_ID, hoja: SHEET_NAME }
  });
});

app.get('/health', async (_req, res) => {
  try {
    const { count, fromCache } = await getTalleres();
    res.json({ ok: true, status: 'up', talleres: count, cache: fromCache });
  } catch (e) {
    res.status(503).json({ ok: false, status: 'down', error: e.message });
  }
});

app.get('/consultar', requireApiKey, handleConsultar);

app.get('/distribuidores', requireApiKey, async (req, res) => {
  try {
    const { items, fromCache, count } = await getDistribuidores();
    const lista = filtrarDistribuidores(items, req.query);
    return res.status(200).json({
      ok: true,
      total_base: count,
      total_filtrado: lista.length,
      fromCache,
      distribuidores: lista
    });
  } catch (e) {
    return res.status(200).json({ ok: false, error: e.message });
  }
});

app.get('/donde-comprar', requireApiKey, async (req, res) => {
  try {
    const pais = String(req.query.pais || '').trim();
    const ciudad = String(req.query.ciudad || '').trim();
    if (!pais || !ciudad) {
      return res.status(200).json({
        ok: false,
        error: 'Indica pais y ciudad.'
      });
    }

    const { items } = await getDistribuidores();
    const lista = filtrarDistribuidores(items, { pais, ciudad });

    if (!lista.length) {
      return res.status(200).json({
        ok: true,
        encontrado: false,
        mensaje: `No hay tienda/distribuidor registrado en ${ciudad}, ${pais}.`,
        distribuidores: []
      });
    }

    return res.status(200).json({
      ok: true,
      encontrado: true,
      consulta: { pais, ciudad },
      distribuidores: lista
    });
  } catch (e) {
    return res.status(200).json({ ok: false, error: e.message });
  }
});

app.get('/talleres', requireApiKey, async (req, res) => {
  try {
    const { talleres, fromCache, count } = await getTalleres();
    const lista = filtrarTalleres(talleres, req.query);
    return res.json({
      ok: true,
      total_base: count,
      total_filtrado: lista.length,
      fromCache,
      talleres: lista
    });
  } catch (e) {
    return res.status(200).json({ ok: false, error: e.message });
  }
});

app.get('/paises', requireApiKey, async (_req, res) => {
  try {
    const { talleres } = await getTalleres();
    const set = new Set();
    talleres.forEach((t) => {
      if (t.pais) set.add(String(t.pais).trim());
    });
    const paises = [...set].sort((a, b) => a.localeCompare(b, 'es'));
    return res.json({ ok: true, total: paises.length, paises });
  } catch (e) {
    return res.status(200).json({ ok: false, error: e.message });
  }
});

app.post('/cache/invalidar', requireApiKey, (_req, res) => {
  invalidarCache();
  res.json({ ok: true, mensaje: 'Caché invalidada.' });
});

app.use((req, res) => {
  res.status(200).json({
    ok: false,
    error: `Ruta no encontrada: ${req.method} ${req.path}`,
    hint: 'Usa GET /consultar?pais=Colombia&ciudad=Bello'
  });
});

app.listen(PORT, () => {
  console.log(`API Consulta Talleres escuchando en http://localhost:${PORT}`);
  console.log(`Endpoint Mirlo: GET http://localhost:${PORT}/consultar`);
});
