/* Prueba de la etapa 1: la app abre sin conexion. */
import { chromium } from 'playwright';

const BASE = 'http://127.0.0.1:8123';
const PAGES = ['registrador.html', 'supervisor.html', 'administrador.html', 'arbol.html'];
let fallos = 0;

function check(ok, label, extra = '') {
  console.log(`${ok ? '  OK  ' : ' FALLA'} ${label}${extra ? ' :: ' + extra : ''}`);
  if (!ok) fallos++;
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/opt/pw-browsers/chromium-1194/chrome-linux/chrome' });

for (const p of PAGES) {
  console.log(`\n=== ${p} ===`);
  const ctx = await browser.newContext({ serviceWorkers: 'allow' });
  const page = await ctx.newPage();
  const errores = [];
  page.on('console', (m) => { if (m.type() === 'error') errores.push(m.text()); });
  page.on('pageerror', (e) => errores.push('pageerror: ' + e.message));

  // --- con conexion ---
  await page.goto(`${BASE}/${p}`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(600);

  const externas = await page.evaluate(() =>
    performance.getEntriesByType('resource')
      .map((r) => r.name)
      .filter((n) => !n.startsWith(location.origin) && !n.startsWith('data:') && !n.startsWith('blob:'))
      .filter((n) => !n.includes('supabase.co')));
  check(externas.length === 0, 'sin peticiones a CDN externos', externas.slice(0, 3).join(', '));

  const iconos = await page.evaluate(() => ({
    spans: document.querySelectorAll('.material-symbols-outlined').length,
    svgs: document.querySelectorAll('svg.ic').length,
  }));
  check(iconos.spans === 0 && iconos.svgs > 0,
    `iconos convertidos a SVG (${iconos.svgs} svg, ${iconos.spans} spans sin convertir)`);

  const fuente = await page.evaluate(async () => {
    await document.fonts.ready;
    return document.fonts.check('16px "Public Sans"');
  });
  check(fuente, 'Public Sans cargada desde el propio servidor');

  const sb = await page.evaluate(() => typeof window.supabase?.createClient === 'function');
  check(sb, 'cliente Supabase disponible (UMD local)');

  check(errores.length === 0, 'sin errores de consola', errores.slice(0, 2).join(' | '));

  // --- sin conexion (modo avion) ---
  await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.register('./sw.js');
    await navigator.serviceWorker.ready;
    return reg.active?.state;
  });
  await page.waitForTimeout(1500);

  await ctx.setOffline(true);
  const errOffline = [];
  page.on('pageerror', (e) => errOffline.push(e.message));
  const resp = await page.goto(`${BASE}/${p}`, { waitUntil: 'domcontentloaded' }).catch((e) => ({ err: e.message }));
  await page.waitForTimeout(900);

  const pintado = await page.evaluate(() => ({
    visible: document.body && document.body.innerText.trim().length > 20,
    svgs: document.querySelectorAll('svg.ic').length,
    sb: typeof window.supabase?.createClient === 'function',
  })).catch(() => ({ visible: false, svgs: 0, sb: false }));

  check(!resp?.err && pintado.visible, 'SIN CONEXION: la pagina abre y pinta contenido', resp?.err || '');
  check(pintado.svgs > 0, `SIN CONEXION: iconos presentes (${pintado.svgs})`);
  check(pintado.sb, 'SIN CONEXION: libreria Supabase disponible desde cache');

  await ctx.setOffline(false);
  await ctx.close();
}

await browser.close();
console.log(`\n${fallos === 0 ? 'TODO CORRECTO' : fallos + ' COMPROBACIONES FALLIDAS'}`);
process.exit(fallos === 0 ? 0 : 1);
