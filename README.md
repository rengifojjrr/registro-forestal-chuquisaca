# Registro Forestal Beta — Identidad digital y supervisión de árboles

MVP funcional del piloto "Parque del Este". Registro individual de árboles con
fotos, GPS y mediciones; sugerencia de especie por **Gemini (IA real, activa)**;
revisión y aprobación por un supervisor; panel de administración con mapa,
métricas reales, usuarios, auditoría y exportaciones; ficha digital pública
con QR para árboles aprobados.

## Enlaces

- Registrador: `registrador.html`
- Supervisor: `supervisor.html`
- Administrador: `administrador.html`
- Ficha pública (destino del QR): `arbol.html?codigo=PDE-2026-000001`

## Cuentas de demostración

| Rol | Correo | Contraseña |
|---|---|---|
| Registrador | `registrador@demo.local` | `Bosque7-Registro-2026` |
| Supervisor | `supervisor@demo.local` | `Bosque7-Revision-2026` |
| Administrador | `administrador@demo.local` | `Bosque7-Panel-2026` |

Son cuentas reales de Supabase Auth (no un atajo de demo) — cambia estas
contraseñas o crea cuentas nuevas desde el panel de administrador antes de
usar el sistema con datos reales.

## Arquitectura

Tres páginas HTML independientes (una por rol), sin build ni framework,
publicadas como archivos estáticos. **Todas las dependencias se sirven desde
este mismo repositorio** (`vendor/`): supabase-js, MapLibre, qrcode-generator y
la tipografía Public Sans. No queda ninguna petición a CDN externos — es lo que
permite que la app abra sin conexión. Los iconos son SVG en línea
(`vendor/icons.js`) en vez de la fuente Material Symbols, que no se puede
recortar porque cada icono se resuelve por ligadura y todos los nombres
comparten letras (el cierre arrastra los 6.591 glifos, 3,9 MB).

Backend 100% en Supabase (mismo proyecto que ya usa el resto de este
repositorio, con prefijo de tablas `forest_`):

- **Auth**: Supabase Auth (email + contraseña), sin registro público — los
  usuarios los crea el administrador.
- **Base de datos**: Postgres con RLS activado en todas las tablas. No hay
  políticas públicas: todo acceso pasa por funciones `SECURITY DEFINER`
  (`forest_*`), que verifican el rol del usuario contra `forest_profiles`
  antes de leer o escribir. Esto es lo que impide, por ejemplo, que un
  registrador apruebe su propio árbol o que alguien edite un registro ya
  aprobado.
- **Storage**: bucket privado `forest-photos`. Las fotos solo las puede subir
  el registrador dueño del árbol; verlas pueden el dueño, supervisor y
  administrador siempre, y cualquier persona (anónimo) solo si el árbol está
  `APROBADO` — así la ficha pública puede mostrar fotos sin exponer el resto.
- **IA**: función Edge `forest-ai-recognize`, con un adaptador intercambiable
  (`mock` o `gemini`). Actualmente configurado en **`gemini`** — la sugerencia
  de especie analiza de verdad las fotos subidas usando Gemini
  (`gemini-flash-latest`). La IA nunca bloquea el registro: si la llamada
  falla o no hay clave configurada, cae automáticamente a una sugerencia de
  respaldo (mock) y se avisa "Reconocimiento no disponible", sin interrumpir
  el envío.
- **Creación de usuarios**: función Edge `forest-admin-users`, la única
  pieza que usa la `service_role key` (nunca sale del servidor); verifica
  que quien llama sea administrador antes de crear la cuenta.
- **Numeración**: código visible tipo `PDE-2026-000001` generado con una
  secuencia en base de datos (`forest_next_codigo`), no contando filas desde
  el cliente — evita colisiones bajo uso concurrente.
- **Auditoría**: cada cambio de estado escribe un evento en
  `forest_audit_events` (usuario, fecha, estado anterior/nuevo, comentario).
  No existe ninguna función que borre auditoría.

## Configuración de la IA (Gemini activo)

El proveedor de reconocimiento (`TREE_RECOGNITION_PROVIDER`, `GEMINI_API_KEY`,
`GEMINI_MODEL`) se guarda en la tabla `forest_secrets` — una tabla con RLS
activado y sin ninguna política de acceso para `anon`/`authenticated`, así
que solo la función Edge (usando la `service_role key`, que nunca sale del
servidor) puede leerla. Ningún usuario, ni siquiera el administrador desde la
interfaz, puede ver la clave.

Hoy está configurado así:
- `TREE_RECOGNITION_PROVIDER = gemini`
- `GEMINI_MODEL = gemini-flash-latest`
- `GEMINI_API_KEY` = una clave real de Google AI Studio, ya probada con una
  foto real (identificó correctamente un Araguaney/Handroanthus chrysanthus).

Para cambiar de clave o volver a mock, se actualiza esa misma tabla (no hay
que tocar ningún HTML ni redeplegar nada del lado del cliente):

```sql
update forest_secrets set value = 'nueva-clave' where key = 'GEMINI_API_KEY';
-- o para volver a modo de prueba sin depender de ninguna cuenta externa:
update forest_secrets set value = 'mock' where key = 'TREE_RECOGNITION_PROVIDER';
```

Si Gemini falla por cualquier razón (cuota agotada, imagen no reconocible,
etc.), cae automáticamente a una sugerencia de respaldo sin interrumpir el
registro — nunca bloquea el envío.

## Funcionamiento sin conexión

La app del registrador es **local-first**: cada registro nace en el teléfono y
el servidor lo confirma después. Se puede trabajar una jornada entera sin señal.

**Dónde se guarda.** IndexedDB, en dos bases separadas a propósito:

- `forestal-ref-v1` — compartida por dispositivo. Solo el catálogo de especies
  (dato público), así que si tres voluntarios usan el mismo teléfono se
  descarga una vez.
- `forestal-u-<idUsuario>` — una por persona: sus árboles, sus fotos y su cola
  de envío. El aislamiento es físico, no un filtro por columna: al cerrar
  sesión se puede borrar entera sin tocar la del compañero.

**El código oficial nunca se inventa en el teléfono.** `forest_next_codigo` es
una secuencia atómica de la base de datos; generarlo en el cliente produciría
códigos duplicados en cuanto dos voluntarios registraran a la vez. Sin conexión
el árbol muestra una referencia provisional corta (`L-4F2A`) y el código real
(`PDE-2026-000042`) llega al sincronizar.

**Sincronización por estado, no por lista de acciones.** Se envía el estado
final del registro en una sola llamada idempotente (`forest_sync_tree`, con el
UUID local como clave). Un envío interrumpido se reintenta sin duplicar, y
varias ediciones seguidas se funden en un solo envío. Orden por registro:
alta/edición → fotos → envío a revisión; no se marca como sincronizado hasta
confirmar los tres pasos.

**Conflictos: nunca se pierde nada.** El teléfono recuerda cómo estaba el
registro en el servidor la última vez que lo vio. Si el supervisor lo cambió
mientras no había señal, no se sobrescribe: se guardan las dos versiones, se
resaltan los campos que difieren y decide la persona. La versión descartada
queda en la auditoría. Si el registro ya salió de manos del registrador
(aprobado, en revisión…), el servidor manda y el teléfono no lo reescribe ni
forzando.

**La IA no bloquea.** El reconocimiento por foto necesita conexión, así que sin
señal queda en cola y se ejecuta solo al reconectar. Mientras tanto se puede
elegir del catálogo descargado, con buscador y sinónimos, y se ofrecen las
especies más frecuentes registradas a menos de 500 m — una pista estadística,
presentada como tal, no un reconocimiento visual.

**Sesión sin conexión.** Sin red no se puede validar el token contra el
servidor. Se reabre la última sesión verificada dentro de una ventana de **30
días**; pasado ese plazo hace falta reconectar. El primer inicio de sesión en un
teléfono siempre necesita conexión.

**Espacio.** La pantalla «Cola» muestra qué falta por subir y cuánto ocupa. Solo
se puede liberar lo que el servidor ya confirmó: lo pendiente no se borra nunca.
La app pide `navigator.storage.persist()` para que el navegador no desaloje la
cola.

**Mapa sin conexión.** El service worker guarda los mosaicos ya visitados, así
que las zonas recorridas se siguen viendo. Un mapa base completo del área
(paquete PMTiles de decenas de MB) queda pendiente.

## Matriz de permisos (resumen)

| Acción | Registrador | Supervisor | Administrador |
|---|---|---|---|
| Crear árbol | Sí | No | No |
| Editar borrador/devuelto propio | Sí | No | No |
| Ver todos los árboles | No (solo propios) | Sí (mapa/historial/bandeja) | Sí |
| Aprobar/rechazar/devolver | No | Sí (no los propios) | No vía UI |
| Solicitar especie nueva | No | Sí | — |
| Aprobar especie nueva / usuarios pendientes | No | No | Sí |
| Gestionar usuarios | No | No | Sí |
| Exportar | Solo propios (vista) | — | Todos (CSV/JSON) |
| Borrar auditoría | No | No | No (nadie puede) |

## Auto-registro de voluntarios (registrador)

Desde la pantalla de login de `registrador.html`, cualquier persona puede
crear su propia cuenta (nombre, apellido, cédula, teléfono, correo,
contraseña) sin intervención del administrador. La cuenta queda:

- Creada en Supabase Auth (envía correo de confirmación de email — sujeto al
  límite de envíos del correo transaccional por defecto de Supabase; para
  producción real conviene configurar un proveedor SMTP propio).
- Con perfil `forest_profiles` en estado `activo = false` (pendiente), rol
  `registrador` fijo — un trigger de base de datos (`forest_on_auth_user_created`)
  crea este perfil automáticamente al detectar el flag `self_registered` en
  los metadatos del usuario.
- Bloqueada para iniciar sesión hasta que un administrador la active desde
  "Usuarios" (se distingue con la etiqueta "Pendiente de aprobación").

## Solicitud de especie nueva (supervisor → administrador)

Si un supervisor revisa un árbol cuya especie declarada no está en el
catálogo, la pantalla de revisión se lo advierte y permite enviar una
solicitud (`forest_species_requests`). El administrador la ve y aprueba o
rechaza desde "Especies"; al aprobarla se crea automáticamente la entrada en
`forest_species_catalog` con el nombre propuesto.

## Limitaciones conocidas de esta beta

- El reconocimiento por IA usa Gemini (modelo genérico de Google, no un
  modelo propio entrenado específicamente con especies venezolanas); las
  fotos se comprimen en el navegador y se eliminan metadatos EXIF al
  re-codificarlas en canvas antes de subirlas o enviarlas a Gemini.
- No incluye: créditos de carbono, bonos verdes, trazabilidad de madera,
  drones/satélites, ni permisos forestales — están fuera de alcance de esta
  beta a propósito.
- La detección de duplicados cercanos es manual (el supervisor la revisa
  por ubicación/fotos); no hay una alerta automática todavía.
- El mapa base necesita conexión la primera vez: sin señal solo se ven los
  mosaicos ya visitados.
- El reconocimiento por IA no funciona sin conexión (queda en cola). No existe
  un modelo de especies venezolanas que quepa en el teléfono, así que no se
  finge lo contrario.
- Las páginas de supervisor y administrador se benefician del arranque sin
  conexión, pero sus operaciones (aprobar, gestionar usuarios) siguen
  necesitando red: son decisiones que deben quedar registradas en el servidor.
- Probado en navegador de escritorio y emulación móvil; falta una pasada en
  teléfonos Android e iPhone reales.

## Pruebas

```bash
npm install
npm run servir      # en otra terminal
npm test
```

| Prueba | Qué verifica |
|---|---|
| `tests/01-arranque-sin-conexion.mjs` | Las 4 páginas cargan sin ninguna petición externa y siguen abriendo en modo avión tras registrar el service worker. |
| `tests/02-registro-sin-conexion.mjs` | Captura completa sin señal, supervivencia a la recarga, sincronización automática, idempotencia y resolución de conflictos. Corre contra un backend simulado (`tests/backend-simulado.js`): determinista, sin red y sin crear árboles de prueba en producción. |

`tests/proxy-conectar.mjs` solo hace falta en entornos donde el navegador no
tiene salida directa a internet.

## Exportar / migrar datos

Desde "Administrador → Exportaciones" se descarga CSV o JSON de todos los
árboles, y JSON de la auditoría completa. Como la base es Postgres estándar
con IDs propios (UUID) y fotos organizadas por carpeta de árbol en Storage,
migrar a un Postgres autogestionado en el futuro no requiere cambiar el
identificador de ningún árbol ni su historial.
