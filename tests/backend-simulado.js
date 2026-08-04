/*
 * Backend simulado para las pruebas del modo sin conexion.
 *
 * Se sirve en lugar de vendor/supabase.js, asi que el codigo de la app corre sin
 * ninguna modificacion. Reproduce la semantica de las funciones reales que le
 * importan a la sincronizacion: forest_sync_tree es idempotente por client_id,
 * el codigo visible lo asigna el servidor, y la concurrencia optimista devuelve
 * "conflict" en vez de sobrescribir.
 *
 * Ventaja frente a apuntar a produccion: la prueba es determinista, corre sin
 * red y no crea arboles de prueba en la base real.
 */
(function () {
  'use strict';

  var estado = {
    sesion: null,
    secuencia: 100,
    arboles: [],   // filas "del servidor"
    fotos: [],
    especies: [
      { id: 'sp-1', nombre_comun: 'Araguaney', nombre_cientifico: 'Handroanthus chrysanthus', sinonimos: ['Tajibo'], fotos: [] },
      { id: 'sp-2', nombre_comun: 'Apamate', nombre_cientifico: 'Tabebuia rosea', sinonimos: [], fotos: [] },
      { id: 'sp-3', nombre_comun: 'Samán', nombre_cientifico: 'Samanea saman', sinonimos: [], fotos: [] },
    ],
    // Palancas para que la prueba provoque situaciones concretas.
    forzarConflictoEn: null,   // client_id que devolvera "conflict"
    llamadas: [],
  };
  window.__backendSimulado = estado;

  var PERFIL = {
    id: 'usuario-de-prueba-0001', nombre: 'Marisol', email: 'registrador@demo.local',
    rol: 'registrador', activo: true,
  };
  var PROYECTO = { id: 'proyecto-0001', nombre: 'Parque del Este', prefijo: 'PDE', anio_activo: 2026 };

  function ok(data) { return Promise.resolve({ data: data, error: null }); }
  function fallo(msg) { return Promise.resolve({ data: null, error: { message: msg } }); }

  function siguienteCodigo() {
    estado.secuencia++;
    return 'PDE-2026-' + String(estado.secuencia).padStart(6, '0');
  }

  var CAMPOS = ['tipo', 'lat', 'lng', 'precision_m', 'capturado_en', 'altura_m', 'dap_cm',
    'diametro_copa_m', 'condicion', 'observaciones', 'nombre_comun_declarado',
    'nombre_cientifico_tentativo'];

  function rpc(nombre, args) {
    estado.llamadas.push({ nombre: nombre, args: args });

    if (nombre === 'forest_get_my_profile') return ok(PERFIL);
    if (nombre === 'forest_get_default_project') return ok(PROYECTO);
    if (nombre === 'forest_list_species') return ok(estado.especies.slice());

    if (nombre === 'forest_list_my_trees') {
      return ok(estado.arboles.map(function (t) {
        return { tree: t, foto_principal: null, ultima_revision: null };
      }));
    }

    if (nombre === 'forest_sync_tree') {
      var fila = estado.arboles.filter(function (t) { return t.client_id === args.p_client_id; })[0];

      if (!fila) {
        fila = {
          id: 'srv-' + args.p_client_id.slice(0, 8),
          client_id: args.p_client_id,
          codigo_visible: siguienteCodigo(),
          project_id: args.p_project_id,
          registrador_id: PERFIL.id,
          estado: 'BORRADOR',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
        CAMPOS.forEach(function (k) { fila[k] = args.p_payload[k] === undefined ? null : args.p_payload[k]; });
        estado.arboles.push(fila);
        return ok({ status: 'ok', created: true, tree: fila });
      }

      if (['BORRADOR', 'REQUIERE_CORRECCION'].indexOf(fila.estado) === -1) {
        return ok({ status: 'blocked', reason: fila.estado, tree: fila });
      }

      var hayConflicto = estado.forzarConflictoEn === args.p_client_id ||
        (args.p_base_updated_at && new Date(fila.updated_at) > new Date(args.p_base_updated_at));
      if (hayConflicto && !args.p_force) {
        return ok({ status: 'conflict', tree: fila });
      }

      CAMPOS.forEach(function (k) {
        if (Object.prototype.hasOwnProperty.call(args.p_payload, k)) fila[k] = args.p_payload[k];
      });
      fila.updated_at = new Date().toISOString();
      if (args.p_force) estado.forzarConflictoEn = null;
      return ok({ status: 'ok', created: false, tree: fila });
    }

    if (nombre === 'forest_sync_photo') {
      var ya = estado.fotos.filter(function (f) {
        return f.tree_id === args.p_tree_id && f.hash === args.p_hash;
      })[0];
      if (ya) return ok(ya);
      var nueva = {
        id: 'foto-' + estado.fotos.length, tree_id: args.p_tree_id,
        tipo: args.p_tipo, storage_path: args.p_storage_path, hash: args.p_hash,
      };
      estado.fotos.push(nueva);
      return ok(nueva);
    }

    if (nombre === 'forest_submit_tree') {
      var t = estado.arboles.filter(function (x) { return x.id === args.p_tree_id; })[0];
      if (!t) return fallo('No existe el registro.');
      if (['BORRADOR', 'REQUIERE_CORRECCION'].indexOf(t.estado) === -1) return fallo('No se puede enviar.');
      t.estado = 'ENVIADO';
      t.updated_at = new Date().toISOString();
      return ok(t);
    }

    if (nombre === 'forest_log_sync_event') return ok(null);
    if (nombre === 'forest_save_ai_prediction') return ok(null);
    if (nombre === 'forest_nearby_trees') return ok([]);

    return fallo('RPC no simulada: ' + nombre);
  }

  window.supabase = {
    createClient: function () {
      return {
        auth: {
          getSession: function () { return Promise.resolve({ data: { session: estado.sesion } }); },
          signInWithPassword: function () {
            estado.sesion = { access_token: 'token-de-prueba', user: { id: PERFIL.id } };
            return Promise.resolve({ data: { session: estado.sesion }, error: null });
          },
          signOut: function () { estado.sesion = null; return Promise.resolve({ error: null }); },
          signUp: function () { return Promise.resolve({ data: {}, error: null }); },
        },
        rpc: function (nombre, args) { return rpc(nombre, args || {}); },
        storage: {
          from: function () {
            return {
              upload: function () { return Promise.resolve({ data: {}, error: null }); },
              createSignedUrl: function () {
                return Promise.resolve({ data: { signedUrl: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=' }, error: null });
              },
            };
          },
        },
      };
    },
  };
})();
