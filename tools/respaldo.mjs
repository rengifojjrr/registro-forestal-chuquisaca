#!/usr/bin/env node
/*
 * Respaldo completo del Registro Forestal.
 *
 * Por que existe: un censo cuesta jornadas de campo. Si el proyecto de Supabase
 * se borra, se corrompe o se suspende por facturacion, no hay forma de
 * reconstruir los datos. El plan gratuito no garantiza respaldos automaticos,
 * asi que esta rutina es la red de seguridad minima.
 *
 * Que guarda:
 *   - Todas las tablas forest_* en JSON (arboles, fotos, especies, placas,
 *     contenido publico, auditoria, perfiles...).
 *   - Los archivos de foto del bucket privado forest-photos.
 *   - Un manifiesto con fecha, totales y suma de verificacion de cada tabla.
 *
 * Que NO guarda, y hay que tener presente:
 *   - Las contrasenas de los usuarios (viven cifradas en auth.users y Supabase
 *     no las exporta). Al restaurar hay que reinvitar a las personas.
 *   - Las claves de forest_secrets, a proposito: no deben acabar en un archivo.
 *
 * Uso:
 *   SUPABASE_SERVICE_KEY=... node tools/respaldo.mjs [carpeta-destino]
 *
 * La clave de servicio se saca de: panel de Supabase -> Project Settings ->
 * API -> service_role. NO la guardes en el repositorio ni la compartas: da
 * acceso total a la base saltandose las reglas de seguridad.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

const URL_BASE = process.env.SUPABASE_URL || 'https://vajbsfgojtunamhrzrpf.supabase.co';
const CLAVE = process.env.SUPABASE_SERVICE_KEY;
const DESTINO = process.argv[2] || `respaldo-${new Date().toISOString().slice(0, 10)}`;

if (!CLAVE) {
  console.error('Falta SUPABASE_SERVICE_KEY.\n' +
    'Obtenla en el panel de Supabase: Project Settings -> API -> service_role.\n' +
    'Ejemplo: SUPABASE_SERVICE_KEY=eyJ... node tools/respaldo.mjs');
  process.exit(1);
}

const TABLAS = [
  'forest_projects', 'forest_profiles', 'forest_species_catalog', 'forest_species_requests',
  'forest_trees', 'forest_tree_photos', 'forest_ai_predictions', 'forest_reviews',
  'forest_audit_events', 'forest_code_sequences',
  'forest_qr_batches', 'forest_qr_tags', 'forest_qr_counter',
  'forest_public_content', 'forest_public_templates',
  'forest_push_subscriptions',
];

const cabeceras = { apikey: CLAVE, Authorization: `Bearer ${CLAVE}` };

/** Descarga una tabla completa, paginando: una sola peticion se corta a 1.000 filas. */
async function descargarTabla(tabla) {
  const filas = [];
  const PASO = 1000;
  for (let desde = 0; ; desde += PASO) {
    const res = await fetch(`${URL_BASE}/rest/v1/${tabla}?select=*`, {
      headers: { ...cabeceras, Range: `${desde}-${desde + PASO - 1}` },
    });
    if (!res.ok) {
      // Una tabla que aun no existe no debe abortar el respaldo entero.
      if (res.status === 404) return null;
      throw new Error(`${tabla}: HTTP ${res.status} ${await res.text()}`);
    }
    const lote = await res.json();
    filas.push(...lote);
    if (lote.length < PASO) break;
  }
  return filas;
}

async function descargarFotos(rutas, carpeta) {
  await mkdir(carpeta, { recursive: true });
  let ok = 0, fallidas = 0;
  for (const ruta of rutas) {
    try {
      const res = await fetch(`${URL_BASE}/storage/v1/object/forest-photos/${ruta}`, { headers: cabeceras });
      if (!res.ok) { fallidas++; continue; }
      const destino = join(carpeta, ruta.replace(/\//g, '__'));
      await writeFile(destino, Buffer.from(await res.arrayBuffer()));
      ok++;
    } catch (e) { fallidas++; }
  }
  return { ok, fallidas };
}

const manifiesto = {
  generado: new Date().toISOString(),
  proyecto: URL_BASE,
  tablas: {},
  fotos: null,
  advertencias: [
    'No incluye contrasenas: al restaurar hay que reinvitar a los usuarios.',
    'No incluye forest_secrets (claves de API), a proposito.',
  ],
};

await mkdir(DESTINO, { recursive: true });
console.log(`Respaldando en ${DESTINO}/\n`);

for (const tabla of TABLAS) {
  process.stdout.write(`  ${tabla.padEnd(28)}`);
  try {
    const filas = await descargarTabla(tabla);
    if (filas === null) { console.log('no existe, se omite'); continue; }
    const json = JSON.stringify(filas, null, 2);
    await writeFile(join(DESTINO, `${tabla}.json`), json);
    manifiesto.tablas[tabla] = {
      filas: filas.length,
      sha256: createHash('sha256').update(json).digest('hex').slice(0, 16),
    };
    console.log(`${filas.length} fila(s)`);
  } catch (e) {
    console.log('ERROR: ' + e.message);
    manifiesto.tablas[tabla] = { error: e.message };
  }
}

// Las fotos son lo unico que no se puede reconstruir desde otra fuente.
const fotos = JSON.parse(await import('node:fs').then(m => m.promises.readFile(join(DESTINO, 'forest_tree_photos.json'), 'utf8')).catch(() => '[]'));
const rutas = fotos.map(f => f.storage_path).filter(Boolean);
if (rutas.length) {
  process.stdout.write(`\n  fotos (${rutas.length})              `);
  manifiesto.fotos = await descargarFotos(rutas, join(DESTINO, 'fotos'));
  console.log(`${manifiesto.fotos.ok} descargadas, ${manifiesto.fotos.fallidas} fallidas`);
}

await writeFile(join(DESTINO, 'manifiesto.json'), JSON.stringify(manifiesto, null, 2));

const totalFilas = Object.values(manifiesto.tablas).reduce((a, t) => a + (t.filas || 0), 0);
console.log(`\nListo: ${totalFilas} filas en ${Object.keys(manifiesto.tablas).length} tablas.`);
console.log(`Guarda esta carpeta fuera del servidor (disco externo o nube distinta a Supabase).`);
