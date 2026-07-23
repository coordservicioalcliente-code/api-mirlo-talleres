const RADIO_KM = Number(process.env.RADIO_KM || 80);
const TIEMPO_MIN_RECOLECCION = Number(process.env.TIEMPO_MIN_RECOLECCION || 30);

function calcularDistanciaKM(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function fetchConTimeout(url, ms = 3500) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const resp = await fetch(url, {
      headers: { 'User-Agent': 'API-Consulta-Talleres/1.0' },
      signal: ctrl.signal
    });
    return resp;
  } finally {
    clearTimeout(timer);
  }
}

async function geocodeQuery(query) {
  try {
    const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(query)}&limit=1`;
    const resp = await fetchConTimeout(url, 3000);
    if (!resp.ok) return null;
    const data = await resp.json();
    if (!data.features?.length) return null;
    const feat = data.features[0];
    return {
      lat: feat.geometry.coordinates[1],
      lng: feat.geometry.coordinates[0],
      label: feat.properties.name || query,
      query_usada: query
    };
  } catch {
    return null;
  }
}

async function geocodificar({ pais, ciudad, direccion, cp }) {
  // CP primero (muy útil en México), luego ciudad/barrio
  const intentos = [];
  if (cp && pais) intentos.push(`${cp}, ${pais}`);
  if (cp && ciudad && pais) intentos.push(`${cp}, ${ciudad}, ${pais}`);
  if (ciudad) intentos.push(`${ciudad}, ${pais}`);
  if (direccion && ciudad) intentos.push(`${direccion}, ${ciudad}, ${pais}`);
  if (direccion && !ciudad) intentos.push(`${direccion}, ${pais}`);

  for (const query of intentos) {
    const hit = await geocodeQuery(query);
    if (hit) return hit;
  }
  return null;
}

async function distanciasReales(origen, candidatos) {
  if (!candidatos.length) return candidatos;

  // Estimación inmediata (rápida). OSRM es opcional con timeout corto.
  candidatos.forEach((t) => {
    t.distancia_km = +t._distLinear.toFixed(2);
    t.tiempo_min = Math.round((t._distLinear / 30) * 60);
    t.tiempo_estimado = true;
  });

  const points = [
    `${origen.lng},${origen.lat}`,
    ...candidatos.map((t) => `${t.lng},${t.lat}`)
  ].join(';');

  const url =
    `https://router.project-osrm.org/table/v1/driving/${points}` +
    `?sources=0&annotations=distance,duration`;

  try {
    const resp = await fetchConTimeout(url, 4000);
    const data = await resp.json();
    if (data.code === 'Ok') {
      candidatos.forEach((t, i) => {
        t.distancia_km = +(data.distances[0][i + 1] / 1000).toFixed(2);
        t.tiempo_min = Math.round(data.durations[0][i + 1] / 60);
        t.tiempo_estimado = false;
      });
    }
  } catch {
    // Ya hay estimación lineal
  }

  return candidatos;
}

function evaluarRecoleccion(tiempoMin) {
  if (tiempoMin === null || tiempoMin === undefined || Number.isNaN(tiempoMin)) {
    return {
      aplica_recoleccion: null,
      criterio: `Sin tiempo de ruta disponible. Regla: aplica si tiempo real >= ${TIEMPO_MIN_RECOLECCION} min.`
    };
  }

  const aplica = tiempoMin >= TIEMPO_MIN_RECOLECCION;
  return {
    aplica_recoleccion: aplica,
    criterio: aplica
      ? `APLICA RECOLECCION (tiempo ${tiempoMin} min >= ${TIEMPO_MIN_RECOLECCION} min)`
      : `NO APLICA RECOLECCION (tiempo ${tiempoMin} min < ${TIEMPO_MIN_RECOLECCION} min)`
  };
}

function formatearTaller(t, index) {
  const tiempo = t.tiempo_min ?? null;
  const evalR = evaluarRecoleccion(tiempo);

  return {
    posicion: index + 1,
    nombre: t.nombre,
    pais: t.pais,
    estado: t.estado,
    ciudad: t.ciudad,
    direccion: t.direccion,
    cp: t.cp,
    lat: t.lat,
    lng: t.lng,
    lineas: t.lineas,
    contacto: t.contacto,
    responsable: t.responsable,
    nit: t.nit,
    horario: t.horario,
    descuento: t.descuento,
    distancia_lineal_km: t._distLinear != null ? +t._distLinear.toFixed(2) : null,
    distancia_km: t.distancia_km ?? (t._distLinear != null ? +t._distLinear.toFixed(2) : null),
    tiempo_min: tiempo,
    aplica_recoleccion: evalR.aplica_recoleccion,
    criterio_recoleccion: evalR.criterio
  };
}

async function consultarTalleresCercanos(talleres, params) {
  const pais = String(params.pais || '').trim();
  const ciudad = String(params.ciudad || '').trim();
  const direccion = String(params.direccion || '').trim();
  const cp = String(params.cp || '').trim();
  const radioKm = Number(params.radio_km || RADIO_KM);
  const limite = Math.min(Number(params.limite || 15), 30);

  if (!pais) {
    return { ok: false, error: 'El parámetro pais es obligatorio.' };
  }
  if (!ciudad && !direccion && !cp) {
    return { ok: false, error: 'Indica al menos ciudad, direccion o cp.' };
  }

  const origen = await geocodificar({ pais, ciudad, direccion, cp });
  if (!origen) {
    return { ok: false, error: 'No se pudo localizar la dirección o ciudad indicada.' };
  }

  const paisNorm = pais.toLowerCase();
  const locales = talleres.filter((t) => (t.pais || '').toLowerCase() === paisNorm);

  const cercanos = [];
  for (const t of locales) {
    const d = calcularDistanciaKM(origen.lat, origen.lng, t.lat, t.lng);
    if (d <= radioKm) {
      cercanos.push({ ...t, _distLinear: d });
    }
  }

  cercanos.sort((a, b) => a._distLinear - b._distLinear);
  const candidatos = cercanos.slice(0, limite);
  await distanciasReales(origen, candidatos);
  candidatos.sort(
    (a, b) =>
      (a.distancia_km ?? a._distLinear) - (b.distancia_km ?? b._distLinear)
  );

  const resultados = candidatos.map(formatearTaller);
  const conRecoleccion = resultados.filter((r) => r.aplica_recoleccion === true);
  const sinRecoleccion = resultados.filter((r) => r.aplica_recoleccion === false);

  return {
    ok: true,
    origen: {
      lat: origen.lat,
      lng: origen.lng,
      label: origen.label,
      consulta: { pais, ciudad, direccion, cp }
    },
    criterio: {
      radio_km: radioKm,
      tiempo_minimo_recoleccion: TIEMPO_MIN_RECOLECCION,
      regla:
        `Si el tiempo real de manejo desde el origen hasta el taller es menor a ${TIEMPO_MIN_RECOLECCION} minutos, NO aplica recolección. ` +
        `Si es mayor o igual a ${TIEMPO_MIN_RECOLECCION} minutos, SÍ aplica recolección.`
    },
    resumen: {
      total_encontrados: resultados.length,
      aplican_recoleccion: conRecoleccion.length,
      no_aplican_recoleccion: sinRecoleccion.length
    },
    talleres: resultados
  };
}

function filtrarTalleres(talleres, params) {
  let lista = [...talleres];
  const pais = String(params.pais || '').trim().toLowerCase();
  const ciudad = String(params.ciudad || '').trim().toLowerCase();
  const q = String(params.q || params.nombre || '').trim().toLowerCase();

  if (pais) lista = lista.filter((t) => (t.pais || '').toLowerCase() === pais);
  if (ciudad) {
    lista = lista.filter((t) =>
      String(t.ciudad || '')
        .toLowerCase()
        .includes(ciudad)
    );
  }
  if (q) {
    lista = lista.filter((t) => {
      const blob = `${t.nombre} ${t.ciudad} ${t.direccion} ${t.contacto}`.toLowerCase();
      return blob.includes(q);
    });
  }

  const limite = Math.min(Number(params.limite || 50), 200);
  return lista.slice(0, limite).map((t, i) => ({
    posicion: i + 1,
    nombre: t.nombre,
    pais: t.pais,
    estado: t.estado,
    ciudad: t.ciudad,
    direccion: t.direccion,
    cp: t.cp,
    lat: t.lat,
    lng: t.lng,
    lineas: t.lineas,
    contacto: t.contacto,
    responsable: t.responsable,
    nit: t.nit,
    horario: t.horario,
    descuento: t.descuento
  }));
}

module.exports = {
  consultarTalleresCercanos,
  filtrarTalleres,
  RADIO_KM,
  TIEMPO_MIN_RECOLECCION
};
