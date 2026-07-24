# Contexto: Registro Forestal Beta (pegar esto en el chat nuevo)

Este es el contexto completo del proyecto **Registro Forestal Beta** (piloto
"Parque del Este"), migrado a su propio repositorio para separarlo del
proyecto CEM/Impulso/MBA, que es un tema totalmente distinto y vive en otro
repositorio.

## Qué es este proyecto

Sistema de registro, monitoreo y trazabilidad de árboles con tres roles:
- **Registrador** (voluntario de campo): registra árboles con fotos, GPS y
  mediciones; recibe una sugerencia de especie por IA (Gemini).
- **Supervisor**: revisa, aprueba/rechaza/devuelve los registros pendientes.
- **Administrador**: panel con mapa, métricas, usuarios, catálogo de
  especies, auditoría y exportaciones.

Cada árbol aprobado tiene una ficha pública con QR (`arbol.html?codigo=...`).

## Repositorio y despliegue

- Repo: `github.com/rengifojjrr/registro-forestal-chuquisaca` (público)
- Archivos en la raíz (sin carpeta contenedora): `registrador.html`,
  `supervisor.html`, `administrador.html`, `arbol.html`,
  `manifest.webmanifest`, `sw.js`, `icons/`.
- **Pendiente de un paso manual único**: activar GitHub Pages en este
  repositorio (Settings → Pages → Source: "Deploy from a branch" → rama
  `main` → carpeta `/ (root)` → Save). El asistente de IA no tiene permisos
  para activar esto vía API — es la única acción que quedó pendiente de la
  migración. Una vez activado, las URLs quedarán como:
  - `https://rengifojjrr.github.io/registro-forestal-chuquisaca/registrador.html`
  - `.../supervisor.html`
  - `.../administrador.html`
  - `.../arbol.html?codigo=PDE-2026-000001`

## La API/backend que hay que conservar tal cual (NO recrear)

Todo el backend sigue siendo el **mismo proyecto Supabase**, no se migró ni
se debe migrar — solo el código estático del frontend cambió de repositorio.

- Proyecto Supabase: `vajbsfgojtunamhrzrpf` (organización "cotizaciones-interactivas")
- URL: `https://vajbsfgojtunamhrzrpf.supabase.co`
- Clave publicable (segura de exponer en el cliente): `sb_publishable_Xljd7Ep1GxBXSPp5F4A1hg_Qg-iESzl`
- Prefijo de todas las tablas/funciones de este proyecto: `forest_`
- Cuentas demo (Supabase Auth real, no atajo):
  - `registrador@demo.local` / `ForestalDemo2026!`
  - `supervisor@demo.local` / `ForestalDemo2026!`
  - `administrador@demo.local` / `ForestalDemo2026!`

### Arquitectura del backend
- RLS activo en todas las tablas `forest_*`, **sin políticas de acceso
  directo**: todo pasa por funciones `SECURITY DEFINER` que verifican el rol
  del que llama contra `forest_profiles`.
- Storage: bucket privado `forest-photos` (fotos de árboles, políticas vía
  funciones helper `forest_can_upload_photo`/`forest_can_view_photo`/
  `forest_is_tree_approved` — nunca inline, porque una policy de storage no
  puede leer una tabla sin políticas propias) y bucket público
  `forest-species-photos` (fotos de referencia del catálogo de especies,
  solo administrador puede subir/borrar).
- IA: Edge Function `forest-ai-recognize`, adaptador intercambiable
  mock/gemini, actualmente en **`gemini`** (modelo `gemini-flash-latest`).
  La clave de Gemini y el proveedor activo se guardan en la tabla
  `forest_secrets` (RLS sin políticas para anon/authenticated — solo la
  service_role dentro de la Edge Function puede leerla). Para rotar la
  clave o volver a modo mock, ver la sección correspondiente en `README.md`.
- Creación de usuarios por el admin: Edge Function `forest-admin-users`.
- Autorregistro de voluntarios: trigger `forest_on_auth_user_created` en
  `auth.users` que crea el perfil pendiente (`activo=false`) cuando el
  metadata trae `self_registered=true`.
- Numeración de árboles: secuencia atómica en BD (`forest_next_codigo`),
  formato `PDE-2026-000001`.

**Lee `README.md` en este mismo repo para la documentación completa de la
matriz de permisos, límites conocidos y cómo exportar/migrar datos.**

## Estado actual (todo lo de abajo ya está en producción, probado end-to-end)

1. MVP funcional completo: registro con foto+GPS+mediciones, IA real de
   Gemini, revisión/aprobación por supervisor, panel de administración,
   ficha pública con QR.
2. Ronda de feedback (18 puntos) ya resuelta: filtros y buscador en "Mis
   registros"; autorregistro de voluntarios; menú de navegación inferior
   (igual en los tres roles, no barra lateral); tablas con scroll
   independiente (no rompen el layout); selector de especie buscable +
   flujo de "solicitar especie nueva" al administrador; ficha del árbol
   como modal (con foto) en vez de un div al fondo de la página; usuarios
   pendientes marcados visualmente; catálogo de especies con descripción y
   fotos de referencia; bloques de estadísticas (KPIs) con su propio scroll
   horizontal independiente para que no rompan la página en el teléfono.
3. Se corrigieron dos bugs reales encontrados durante las pruebas:
   `forest_list_all_trees` bloqueaba al supervisor (mapa/historial vacíos),
   y `nombre_cientifico` tenía una restricción NOT NULL que rompía la
   aprobación de especies solo-con-nombre-común.
4. Se corrigió un bug de caché: el service worker (`sw.js`) servía
   `registrador.html`/`supervisor.html`/`administrador.html` desde caché
   para siempre sin volver a consultar la red — por eso los cambios no se
   veían en el navegador aunque el despliegue fuera correcto. Ahora es
   red-primero con caché solo como respaldo sin conexión.
5. Documento de recomendaciones por perfil ya entregado (`RECOMENDACIONES_MVP.md`
   en este mismo repo).

## Trabajo en curso, no terminado (segunda ronda de mejoras)

El usuario pidió agregar **todas** las recomendaciones del documento
anterior, más "una ubicación más exacta" (mapa con pin arrastrable + mejor
GPS). Se empezó pero se pausó para priorizar que el MVP quedara listo para
una presentación. Estado exacto:

- **Ya aplicado en la base de datos** (dormido, sin interfaz todavía):
  - Columna `forest_trees.asignado_a` + función `forest_assign_tree`
    (asignar expedientes a un supervisor específico).
  - Función `forest_request_reconsideration` (el registrador puede pedir
    reconsideración de un árbol RECHAZADO).
  - Función `forest_nearby_trees` (detectar árboles cercanos por GPS, para
    alertar de posibles duplicados).
  - Tabla `forest_push_subscriptions` + funciones
    `forest_save_push_subscription` / `forest_delete_push_subscription`
    (para notificaciones push reales).
  - Par de claves VAPID ya generado y guardado en `forest_secrets`
    (`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`) para firmar notificaciones
    push cuando se implemente el envío.
  - `forest_list_pending_review` y `forest_dashboard_metrics` ya devuelven
    los campos nuevos necesarios (`asignado_nombre`, `dias_pendiente`,
    `por_registrador`, e incluyen el estado `REQUIERE_ESPECIALISTA` que
    antes desaparecía de toda bandeja — ese también era un bug real).

- **Bloqueado, sin resolver**: desplegar la Edge Function
  `forest-send-push` (la que realmente envía la notificación push usando
  `npm:web-push` + las claves VAPID) fue rechazado dos veces por el sistema
  de permisos de esa sesión, sin quedar claro si fue una decisión
  deliberada o un problema puntual de permisos. Si se retoma este punto,
  probablemente convenga primero confirmar con el usuario si de verdad
  quiere push real del navegador (pide permiso al voluntario, funciona con
  la app cerrada) antes de reintentar el despliegue.

- **Sin empezar todavía** (frontend): mapa con pin arrastrable en el
  wizard del registrador; alerta de duplicado cercano; contador de
  progreso + botón "registrar otro"; UI para solicitar/ver reconsideración;
  comparación visual con fotos de referencia en la revisión del supervisor;
  asignación de expedientes y bandeja "asignados a mí"; indicador de
  antigüedad (SLA) y acciones en lote; importación CSV de especies; reporte
  PDF exportable; analítica por registrador en el dashboard; búsqueda/
  filtro en Auditoría; suite de pruebas E2E versionada; pasada de
  accesibilidad; documentar política de respaldo.

- **Dos cosas que el asistente de IA no puede hacer y requieren acción
  humana**: (1) configurar un proveedor SMTP propio en Supabase (el correo
  transaccional por defecto tiene un límite de envíos bajo — ya se topó
  "email rate limit exceeded" probando el autorregistro varias veces
  seguidas); (2) probar en teléfonos reales (Android/iPhone) — solo se
  probó en navegador de escritorio y emulación móvil vía Playwright.

## Cómo se probó todo (técnica reutilizable)

Las pruebas reales contra el backend en producción se hicieron con
Playwright, sirviendo la carpeta localmente (`http-server -p 8123`) y
usando un pequeño proxy CONNECT local para que el navegador sandboxeado
tuviera salida a internet real. Ese proxy es específico de ese entorno de
sandbox — en una máquina normal (o en otra sesión con acceso a internet
directo) no hace falta, solo `npx playwright test` normal.

## Nota sobre el repositorio anterior

El código sigue existiendo también en
`rengifojjrr/CEM-IMPULSO-MBA.-etc` (carpeta `registro-forestal/`) porque no
se borró todavía de ahí — se dejó intacto a propósito para no romper los
enlaces que el usuario estaba probando justo antes de una presentación. Si
ya no hace falta, se puede borrar esa carpeta del repo viejo como paso de
limpieza final de la migración.
