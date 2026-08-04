# Mejoras pendientes y riesgos conocidos

Estado de las 11 mejoras identificadas en la revisión del sistema, ordenadas
por riesgo real. Se actualiza a medida que se resuelven.

Leyenda: **Hecho** · **Parcial** · **Requiere decisión** (no depende del código)

---

## Bloqueantes antes de imprimir placas en serie

### 1. Dominio definitivo de los QR — **Requiere decisión**

Los QR apuntan a `rengifojjrr.github.io/registro-forestal-chuquisaca`, una
cuenta personal de GitHub.

**Es la única decisión irreversible del sistema.** Cuando las placas estén
atornilladas a los árboles, cambiar de dominio las inutiliza todas y no se
pueden reimprimir. Todo lo demás se corrige por software; esto no.

Antes de mandar a imprimir un lote real hay que fijar el dominio institucional
y apuntar los QR ahí. Si el dominio definitivo tarda, una alternativa es
imprimir apuntando a un dominio propio corto que luego se pueda redirigir
—pero eso exige tenerlo contratado antes de imprimir.

### 2. Respaldo de datos — **Parcial**

Un censo cuesta jornadas de campo y no se puede reconstruir. El plan gratuito
de Supabase no garantiza respaldos automáticos.

Hecho: `tools/respaldo.mjs` exporta todas las tablas y las fotos a disco.

```bash
SUPABASE_SERVICE_KEY=... node tools/respaldo.mjs
```

Pendiente de decisión: con qué frecuencia se ejecuta, quién lo custodia y
dónde se guarda (debe ser fuera de Supabase). Lo mínimo razonable es semanal
durante el censo y antes de cualquier cambio de esquema.

No incluye contraseñas —Supabase no las exporta— así que al restaurar hay que
reinvitar a los usuarios.

### 3. Credenciales de administrador publicadas — **Requiere decisión**

Las contraseñas de las tres cuentas demo están visibles en el sitio público.
Cualquiera con el enlace entra como administrador: puede generar placas,
borrar especies y ver todo.

Hoy el riesgo es bajo porque la base está casi vacía. Deja de serlo el día que
entren datos reales. Antes de eso hay que quitarlas del sitio y crear cuentas
nominales para cada persona.

Nota: las contraseñas anteriores siguen en el historial de git. Están
revocadas, pero no deben reutilizarse nunca.

---

## Deudas de implementación

### 4. Tipo de árbol sin interfaz — **Hecho**

La columna `tipo` existía pero no había forma de fijarla: todos los árboles
nacían como `PUBLICO` y la distinción era inalcanzable desde las apps.

Resuelto: el registrador lo elige en el paso de mediciones, viaja con la
sincronización, se muestra en la revisión final antes de enviar, y el
administrador puede cambiarlo después desde la ficha (queda en auditoría).

### 5. Editor de plantilla en JSON crudo — **Pendiente**

La plantilla global de las fichas públicas se edita escribiendo JSON. Funciona,
pero un administrador no técnico lo romperá con una coma mal puesta. Necesita
botones («+ Añadir pregunta», «+ Añadir texto») en vez de un área de texto.

Estimado: 8–10 h.

### 6. Escáner de cámara para vincular placas — **Pendiente**

Vincular una placa a un árbol requiere teclear el código de 7 caracteres. Con
200 árboles, es una fuente garantizada de errores de transcripción.

Requiere añadir una librería de lectura de QR a `vendor/` (~40 KB). Es la
primera dependencia nueva desde que se eliminaron los CDN, así que conviene
elegirla con cuidado para no comprometer el arranque sin conexión.

Estimado: 14 h.

### 7. Pruebas solo del registrador — **Pendiente**

`tests/01` y `tests/02` cubren el arranque sin conexión y el ciclo completo de
captura. Supervisor y administrador no tienen cobertura automatizada: cada
cambio ahí se verifica a mano, que es exactamente como se cuelan las
regresiones.

Estimado: 10 h.

---

## Fragilidades estructurales

### 8. Base compartida con otros productos — **Requiere decisión**

El proyecto Supabase `vajbsfgojtunamhrzrpf` contiene también tablas de
cotizaciones y certificados de proyectos ajenos. RLS aísla los datos, pero
para un sistema institucional es un problema de gobernanza, y operativo:
alguien trabajando en otro producto puede afectar esta base.

Mover el sistema a un proyecto propio es una migración planificable —el
esquema está versionado en `supabase/migrations/`— pero hay que decidirlo
antes de que haya volumen de datos.

### 9. IA atada a una facturación personal — **Requiere decisión**

El reconocimiento de especie usa una clave de Google de una cuenta personal.
Ya se cayó una vez por impago y el sistema quedó sin identificación de especie
hasta resolverlo.

Para producción debería ir contra una cuenta institucional, con alertas de
cuota y un responsable de facturación identificado.

### 10. Almacenamiento sin poda — **Pendiente**

Hay fotos huérfanas en el bucket (de árboles ya borrados) que no se pueden
eliminar por SQL: Supabase lo bloquea y exige la API de Storage. No existe
rutina de limpieza, así que el almacenamiento solo crece.

Con miles de árboles y 4 fotos cada uno, conviene resolverlo antes de que el
volumen obligue a subir de plan.

### 11. Sincronización en iPhone requiere abrir la app — **Limitación de iOS**

iOS no soporta Background Sync. Está mitigado con sincronización al recuperar
conexión y comprobación periódica mientras la app está abierta, pero un
voluntario que registre 30 árboles y no vuelva a abrir la app los mantiene en
el teléfono.

No tiene solución técnica desde la app. Se cubre con procedimiento: pedir a los
voluntarios que abran la app al volver a zona con cobertura, y vigilar desde el
panel el indicador de registros sin sincronizar.
