/*
 * Captura sin conexion, extremo a extremo, contra un backend simulado.
 *
 * Cubre lo que de verdad puede romperse en el cliente: que las fotos se guarden
 * antes de existir red, que el codigo oficial NO se invente en el telefono, que
 * nada se pierda al recargar, que la sincronizacion sea idempotente y que un
 * conflicto se resuelva sin perder ninguna de las dos versiones.
 *
 *   npx http-server -p 8123 -c-1 .
 *   node tests/02-registro-sin-conexion.mjs
 */
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const AQUI = dirname(fileURLToPath(import.meta.url));
const BASE = process.env.BASE_URL || 'http://127.0.0.1:8123';
const SIMULADO = readFileSync(join(AQUI, 'backend-simulado.js'), 'utf8');

let fallos = 0;
function check(ok, label, extra = '') {
  console.log(`${ok ? '  OK  ' : ' FALLA'} ${label}${extra ? ' :: ' + extra : ''}`);
  if (!ok) fallos++;
}

const JPEG_1PX = Buffer.from(
  '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0a' +
  'HBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAA' +
  'AAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==', 'base64');

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
});
const ctx = await browser.newContext({
  serviceWorkers: 'block',   // el service worker no interviene en esta prueba
  permissions: ['geolocation'],
  geolocation: { latitude: 10.4806, longitude: -66.9036 },
});

// Todo se sirve desde disco: la prueba no depende de un servidor ni de la red,
// asi que se puede recargar con la conexion cortada sin usar el service worker
// (aqui esta bloqueado a proposito, su cometido lo cubre la prueba 01).
const RAIZ = join(AQUI, '..');
const TIPOS = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.woff2': 'font/woff2',
};

await ctx.route('**/*', (route) => {
  const url = new URL(route.request().url());

  // El backend simulado ocupa el lugar de la libreria real: la app no cambia.
  if (url.pathname.endsWith('/vendor/supabase.js')) {
    return route.fulfill({ status: 200, contentType: TIPOS['.js'], body: SIMULADO });
  }
  if (url.pathname.includes('/functions/v1/forest-ai-recognize')) {
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      provider: 'mock', modelVersion: 'prueba', commonName: 'Araguaney',
      scientificName: 'Handroanthus chrysanthus', confidence: 0.87,
      alternatives: [], visibleCharacteristics: [], requiresHumanReview: true, warnings: [],
    }) });
  }

  const rel = url.pathname === '/' ? 'registrador.html' : url.pathname.replace(/^\//, '');
  const ext = rel.slice(rel.lastIndexOf('.'));
  try {
    return route.fulfill({ status: 200, contentType: TIPOS[ext] || 'application/octet-stream',
      body: readFileSync(join(RAIZ, rel)) });
  } catch (e) {
    return route.fulfill({ status: 404, body: 'no encontrado: ' + rel });
  }
});

const page = await ctx.newPage();
const errores = [];
page.on('pageerror', (e) => errores.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errores.push(m.text()); });

/** Lee el ultimo registro guardado en el telefono. */
const ultimoLocal = () => page.evaluate(async () => {
  const perfil = JSON.parse(localStorage.getItem('forestal_perfil_registrador'));
  const store = window.ForestalDB.store(perfil.perfil.id);
  const trees = await store.allTrees();
  const t = trees.sort((a, b) => new Date(b.created_at) - new Date(a.created_at))[0];
  if (!t) return null;
  const fotos = await store.photosOf(t.local_id);
  return {
    local_id: t.local_id, sync: t.sync, estado: t.estado, codigo: t.codigo_visible,
    server_id: t.server_id, quiere_enviar: t.quiere_enviar, error: t.error,
    altura: t.data.altura_m, lat: t.data.lat, especie: t.data.nombre_comun_declarado,
    iaPendiente: !!(t.ai && t.ai.pendiente), conflicto: !!t.conflicto,
    fotos: fotos.length, fotosConBlob: fotos.filter((f) => f.blob).length,
    fotosSubidas: fotos.filter((f) => f.subida).length,
    totalArboles: trees.length,
  };
});

console.log('\n=== 1. Entrar con conexion y descargar el catalogo ===');
await page.goto(`${BASE}/registrador.html`, { waitUntil: 'networkidle' });
await page.fill('#loginEmail', 'registrador@demo.local');
await page.fill('#loginPassword', 'clave-de-prueba');
await page.click('#loginForm button[type="submit"]');
await page.waitForSelector('#appShell:not(.hidden)', { timeout: 15000 });
await page.waitForTimeout(1500);
const catalogo = await page.evaluate(async () => (await window.ForestalDB.ref.allSpecies()).length);
check(catalogo === 3, `catalogo de especies descargado al telefono (${catalogo})`);

console.log('\n=== 2. Sin conexion: registrar un arbol completo ===');
await ctx.setOffline(true);
await page.evaluate(() => window.dispatchEvent(new Event('offline')));
await page.waitForTimeout(300);
check(await page.locator('#fOfflineBar').count() === 1, 'aparece el aviso de trabajo sin conexion');

await page.click('nav.bottomnav button[data-view="nuevo"]');
await page.waitForSelector('#viewWizard:not(.hidden)');
const ref = await page.textContent('#wizardCodigo');
check(/Referencia L-/.test(ref || ''), 'el registro nace con referencia provisional', ref);
check(await page.locator('#btnWizardNext').isDisabled(), 'sin fotos, "Siguiente" esta deshabilitado');

for (const tipo of ['arbol_completo', 'hoja', 'corteza']) {
  await page.setInputFiles(`[data-input="${tipo}"]`, { name: `${tipo}.jpg`, mimeType: 'image/jpeg', buffer: JPEG_1PX });
  await page.waitForTimeout(350);
}
let est = await ultimoLocal();
check(est.fotos === 3 && est.fotosConBlob === 3, 'las 3 fotos se guardan en el telefono al instante');
check(!(await page.locator('#btnWizardNext').isDisabled()), 'con las 3 fotos obligatorias, "Siguiente" se habilita');
await page.click('#btnWizardNext');

await page.waitForSelector('#btnGps');
await page.click('#btnGps');
await page.waitForTimeout(900);
await page.click('#btnWizardNext');

await page.waitForSelector('#mAltura');
await page.fill('#mAltura', '12.5');
await page.fill('#mDap', '48');
await page.click('[data-cond="sano"]');
// El tipo se elige en campo: este va a un area de forestacion.
check(await page.locator('[data-tipo="MANEJO"]').count() === 1, 'el paso de mediciones ofrece elegir el tipo de árbol');
await page.click('[data-tipo="MANEJO"]');
await page.click('#btnWizardNext');

await page.waitForTimeout(700);
const textoIa = await page.textContent('#wizardStepContent');
check(/Análisis en espera|no te detiene/i.test(textoIa || ''), 'el paso de IA avisa que queda en cola');
check(!(await page.locator('#btnWizardNext').isDisabled()), 'sin conexion el paso de IA NO bloquea el avance');
check(/Elegir del catálogo/i.test(textoIa || ''), 'ofrece elegir especie del catalogo descargado');

// Elegir especie del catalogo local
await page.fill('#buscarEspecie', 'Arag');
await page.waitForTimeout(250);
await page.click('[data-esp="sp-1"]');
await page.waitForTimeout(300);
await page.click('#btnWizardNext');

await page.waitForTimeout(400);
await page.click('#btnWizardNext');
await page.waitForSelector('.f-sheet');
await page.click('.f-sheet-actions button');
await page.waitForTimeout(900);

est = await ultimoLocal();
check(est.sync === 'cola' && est.quiere_enviar === true, 'el registro queda en cola de envio', JSON.stringify({ sync: est.sync }));
check(est.codigo === null, 'sin conexion NO se inventa un codigo oficial');
check(est.altura === 12.5 && est.lat !== null, 'mediciones y GPS guardados localmente');
check(est.especie === 'Araguaney', 'la especie elegida del catalogo local queda guardada');
check(est.iaPendiente === true, 'el analisis de IA queda pendiente, no perdido');

console.log('\n=== 3. Recargar sin conexion: no se pierde nada ===');
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForTimeout(1800);
const visible = await page.evaluate(() => !document.getElementById('appShell').classList.contains('hidden'));
est = await ultimoLocal();
check(visible, 'la app vuelve a abrir sin conexion con la sesion guardada');
check(est.fotos === 3 && est.sync === 'cola', 'el registro y sus fotos sobreviven a la recarga');

console.log('\n=== 4. Vuelve la conexion: se sincroniza solo ===');
await ctx.setOffline(false);
await page.evaluate(() => window.dispatchEvent(new Event('online')));
await page.waitForTimeout(3500);
est = await ultimoLocal();
check(est.sync === 'sincronizado', 'el registro se sincroniza al recuperar la senal', JSON.stringify({ sync: est.sync, error: est.error }));
check(/^PDE-2026-\d{6}$/.test(est.codigo || ''), 'el servidor asigna el codigo oficial', est.codigo);
check(est.estado === 'ENVIADO', 'queda enviado a revision del supervisor', est.estado);
const tipoServidor = await page.evaluate(() => window.__backendSimulado.arboles[0].tipo);
check(tipoServidor === 'MANEJO', 'el tipo elegido en campo llega al servidor', String(tipoServidor));
check(est.fotosSubidas === 3, `las 3 fotos se subieron (${est.fotosSubidas})`);
check(est.iaPendiente === false, 'el analisis de IA pendiente se ejecuto al reconectar');

// Regresion: la sugerencia se calculaba en el telefono y nunca llegaba al
// servidor, porque cuando se pedia el analisis el arbol aun no tenia
// identificador remoto. El supervisor la recibia como "No disponible".
const prediccion = await page.evaluate(() => {
  const llamadas = window.__backendSimulado.llamadas
    .filter((c) => c.nombre === 'forest_save_ai_prediction');
  return { veces: llamadas.length, treeId: llamadas[0]?.args?.p_tree_id || null,
           especie: llamadas[0]?.args?.p_common_name || null };
});
check(prediccion.veces >= 1 && prediccion.treeId === est.server_id,
  'la sugerencia de la IA queda guardada en el servidor', JSON.stringify(prediccion));
check(prediccion.especie === 'Araguaney', 'se guarda la especie que devolvio el analisis');

console.log('\n=== 5. Sincronizar de nuevo no duplica ===');
const antes = await page.evaluate(() => window.__backendSimulado.arboles.length);
await page.evaluate(() => window.dispatchEvent(new Event('online')));
await page.waitForTimeout(2500);
const despues = await page.evaluate(() => window.__backendSimulado.arboles.length);
const localesDespues = (await ultimoLocal()).totalArboles;
check(antes === despues && despues === 1, `idempotente en el servidor (${antes} -> ${despues})`);
check(localesDespues === 1, `sin duplicados en el telefono (${localesDespues})`);

console.log('\n=== 6. Conflicto: el supervisor edito mientras no habia senal ===');
await page.evaluate(async () => {
  const perfil = JSON.parse(localStorage.getItem('forestal_perfil_registrador'));
  const store = window.ForestalDB.store(perfil.perfil.id);
  const trees = await store.allTrees();
  const t = trees[0];
  // El telefono edita sin conexion...
  t.data.altura_m = 15.9;
  t.sync = 'cola';
  await store.putTree(t);
  // ...y el servidor ya tenia otro valor.
  const srv = window.__backendSimulado.arboles[0];
  srv.estado = 'REQUIERE_CORRECCION';
  srv.altura_m = 20.4;
  window.__backendSimulado.forzarConflictoEn = t.local_id;
});
await page.evaluate(() => window.dispatchEvent(new Event('online')));
await page.waitForTimeout(3000);
est = await ultimoLocal();
check(est.sync === 'conflicto' && est.conflicto, 'se detecta el conflicto en vez de sobrescribir', est.sync);
check(est.altura === 15.9, 'la version local NO se pierde mientras se decide', String(est.altura));
const servidorIntacto = await page.evaluate(() => window.__backendSimulado.arboles[0].altura_m);
check(servidorIntacto === 20.4, 'la version del servidor tampoco se pisa', String(servidorIntacto));

console.log('\n=== 7. Resolver el conflicto conservando la version local ===');
await page.click('nav.bottomnav button[data-view="cola"]');
await page.waitForTimeout(700);
const hayBotonRevisar = await page.locator('#colaConflictos button').count();
check(hayBotonRevisar > 0, 'la cola muestra el conflicto con su boton de revisar');
await page.click('#colaConflictos button');
await page.waitForSelector('.f-sheet');
const textoSheet = await page.textContent('.f-sheet');
check(/En tu teléfono/.test(textoSheet) && /En el servidor/.test(textoSheet),
  'se muestran las dos versiones lado a lado');
await page.click('.f-sheet-actions button:nth-child(2)');   // "Conservar la mía y reenviar"
await page.waitForTimeout(2500);
est = await ultimoLocal();
const servidorTrasResolver = await page.evaluate(() => window.__backendSimulado.arboles[0].altura_m);
check(est.sync === 'sincronizado' && !est.conflicto, 'el conflicto queda resuelto', est.sync);
check(servidorTrasResolver === 15.9, 'se aplico la version elegida por la persona', String(servidorTrasResolver));

const erroresReales = errores.filter((e) => !/Failed to load resource|net::ERR|favicon/i.test(e));
check(erroresReales.length === 0, 'sin errores de JavaScript', erroresReales.slice(0, 3).join(' | '));

await browser.close();
console.log(`\n${fallos === 0 ? 'TODO CORRECTO' : fallos + ' COMPROBACIONES FALLIDAS'}`);
process.exit(fallos === 0 ? 0 : 1);
