/*
 * Motor de sincronizacion.
 *
 * Principio: el telefono es la fuente de verdad de lo que todavia no ha salido
 * de el; el servidor es la fuente de verdad de todo lo demas, y siempre manda
 * sobre el estado de revision. Nada se sobrescribe en silencio.
 *
 * Sincronizacion por estado, no por lista de acciones: se envia el estado final
 * del registro en una sola llamada idempotente (forest_sync_tree, con el UUID
 * local como clave). Si la señal se corta a mitad y se reintenta, actualiza en
 * vez de duplicar; y varias ediciones seguidas se funden en un solo envio.
 *
 * Orden por registro: alta/edicion -> fotos -> envio a revision. Un registro no
 * se marca como sincronizado hasta que los tres pasos estan confirmados.
 */
(function () {
  'use strict';

  var ESTADOS_EDITABLES = ['BORRADOR', 'REQUIERE_CORRECCION'];
  var MAX_INTENTOS = 5;

  var CAMPOS = ['tipo', 'lat', 'lng', 'precision_m', 'capturado_en', 'altura_m', 'dap_cm',
    'diametro_copa_m', 'condicion', 'observaciones', 'nombre_comun_declarado',
    'nombre_cientifico_tentativo'];

  function Sync(opts) {
    this.supabase = opts.supabase;
    this.store = opts.store;
    this.projectId = opts.projectId;
    this.supabaseUrl = opts.supabaseUrl;
    this.supabaseKey = opts.supabaseKey;
    this.corriendo = false;
    this.oyentes = [];
    this._pendienteOtraVuelta = false;
  }

  Sync.prototype.on = function (fn) {
    this.oyentes.push(fn);
    return function () { /* sin baja: el ciclo de vida es el de la pagina */ };
  };

  Sync.prototype.emit = function (evento) {
    this.oyentes.forEach(function (fn) {
      try { fn(evento); } catch (e) { console.warn('[sync] oyente fallo', e); }
    });
  };

  // ------------------------------------------------------------ estado agregado

  Sync.prototype.resumen = async function () {
    var trees = await this.store.allTrees();
    var r = { total: trees.length, pendientes: 0, conflictos: 0, errores: 0, bloqueados: 0, sincronizados: 0, iaPendiente: 0 };
    trees.forEach(function (t) {
      if (t.sync === 'conflicto') r.conflictos++;
      else if (t.sync === 'error') r.errores++;
      else if (t.sync === 'bloqueado') r.bloqueados++;
      else if (t.sync === 'sincronizado') r.sincronizados++;
      else r.pendientes++;
      if (t.ai && (t.ai.pendiente || (t.ai.result && !t.ai.guardada))) r.iaPendiente++;
    });
    r.enCola = r.pendientes + r.errores;
    return r;
  };

  // ------------------------------------------------------------ descarga

  /** Catalogo de especies: permite buscar y sugerir sin conexion. */
  Sync.prototype.descargarCatalogo = async function () {
    var res = await this.supabase.rpc('forest_list_species');
    if (res.error) throw res.error;
    var lista = res.data || [];
    await window.ForestalDB.ref.saveSpecies(lista);
    return lista.length;
  };

  /** Espeja en el dispositivo los arboles del servidor que son de este usuario. */
  Sync.prototype.descargarMisArboles = async function () {
    var res = await this.supabase.rpc('forest_list_my_trees');
    if (res.error) throw res.error;
    var filas = res.data || [];
    var store = this.store;
    var nuevos = 0;

    for (var i = 0; i < filas.length; i++) {
      var srv = filas[i].tree;
      var localId = srv.client_id || null;
      var local = localId ? await store.getTree(localId) : null;

      if (!local) {
        // Buscar por server_id: registros creados en linea antes del modo offline.
        var todos = await store.allTrees();
        local = todos.filter(function (t) { return t.server_id === srv.id; })[0] || null;
      }

      if (!local) {
        await store.putTree(desdeServidor(srv, filas[i]));
        nuevos++;
        continue;
      }

      // Con cambios locales sin enviar no se pisa nada: lo resuelve el envio.
      if (local.sync === 'local' || local.sync === 'cola' || local.sync === 'error') continue;
      if (local.sync === 'conflicto') continue;

      var fusion = desdeServidor(srv, filas[i]);
      fusion.local_id = local.local_id;
      fusion.ai = local.ai || fusion.ai;
      await store.putTree(fusion);
    }
    await store.setMeta('ultima_descarga', new Date().toISOString());
    return { total: filas.length, nuevos: nuevos };
  };

  function desdeServidor(srv, fila) {
    var data = {};
    CAMPOS.forEach(function (k) { data[k] = srv[k] === undefined ? null : srv[k]; });
    return {
      local_id: srv.client_id || srv.id,
      server_id: srv.id,
      client_id: srv.client_id || null,
      codigo_visible: srv.codigo_visible,
      project_id: srv.project_id,
      estado: srv.estado,
      sync: 'sincronizado',
      quiere_enviar: false,
      base_updated_at: srv.updated_at,
      data: data,
      foto_principal: fila ? fila.foto_principal : null,
      ultima_revision: fila ? fila.ultima_revision : null,
      ai: { pendiente: false, result: null },
      conflicto: null,
      error: null,
      intentos: 0,
      created_at: srv.created_at,
      updated_at: srv.updated_at,
    };
  }

  // ------------------------------------------------------------ envio

  Sync.prototype.sincronizar = async function (opts) {
    opts = opts || {};
    if (!navigator.onLine && !opts.forzar) {
      this.emit({ tipo: 'sin-conexion' });
      return { omitido: 'sin-conexion' };
    }
    if (this.corriendo) {
      // Una segunda llamada mientras corre no se pierde: se encola una vuelta mas.
      this._pendienteOtraVuelta = true;
      return { omitido: 'ya-en-curso' };
    }

    this.corriendo = true;
    this.emit({ tipo: 'inicio' });
    var res = { enviados: 0, conflictos: 0, errores: 0, fotos: 0 };

    try {
      var trees = await this.store.allTrees();
      var pendientes = trees.filter(function (t) {
        return t.sync === 'local' || t.sync === 'cola' || t.sync === 'error';
      });

      for (var i = 0; i < pendientes.length; i++) {
        var t = pendientes[i];
        if ((t.intentos || 0) >= MAX_INTENTOS) continue;
        this.emit({ tipo: 'progreso', tree: t, indice: i, total: pendientes.length });
        try {
          var r = await this.enviarArbol(t);
          if (r.status === 'conflict') res.conflictos++;
          else if (r.status === 'ok') { res.enviados++; res.fotos += r.fotos || 0; }
        } catch (err) {
          res.errores++;
          t.sync = 'error';
          t.error = mensaje(err);
          t.intentos = (t.intentos || 0) + 1;
          await this.store.putTree(t);
        }
      }

      // La IA pendiente no bloquea nada: se resuelve al final, si hay red.
      await this.procesarIaPendiente().catch(function (e) { console.warn('[sync] IA pendiente', e); });

      if (opts.descargar !== false) {
        await this.descargarCatalogo().catch(function (e) { console.warn('[sync] catalogo', e); });
        await this.descargarMisArboles().catch(function (e) { console.warn('[sync] arboles', e); });
      }
    } finally {
      this.corriendo = false;
      this.emit({ tipo: 'fin', resultado: res });
    }

    if (this._pendienteOtraVuelta) {
      this._pendienteOtraVuelta = false;
      return this.sincronizar({ descargar: false });
    }
    return res;
  };

  Sync.prototype.enviarArbol = async function (tree, opts) {
    opts = opts || {};
    var store = this.store;

    tree.sync = 'enviando';
    await store.putTree(tree);
    this.emit({ tipo: 'arbol-enviando', tree: tree });

    var payload = {};
    CAMPOS.forEach(function (k) {
      if (tree.data && tree.data[k] !== undefined) payload[k] = tree.data[k];
    });

    var res = await this.supabase.rpc('forest_sync_tree', {
      p_client_id: tree.local_id,
      p_project_id: tree.project_id || this.projectId,
      p_payload: payload,
      p_base_updated_at: tree.base_updated_at || null,
      p_force: !!opts.forzar,
    });
    if (res.error) throw res.error;

    var out = res.data;

    if (out.status === 'conflict') {
      tree.sync = 'conflicto';
      tree.conflicto = { servidor: out.tree, local: JSON.parse(JSON.stringify(tree.data)) };
      tree.error = null;
      await store.putTree(tree);
      await this.supabase.rpc('forest_log_sync_event', {
        p_tree_id: out.tree.id,
        p_accion: 'conflicto_detectado',
        p_comentario: 'El registro cambio en el servidor mientras el dispositivo estaba sin conexion',
      }).catch(function () { /* la auditoria no debe tumbar la sincronizacion */ });
      this.emit({ tipo: 'conflicto', tree: tree });
      return out;
    }

    if (out.status === 'blocked') {
      // El supervisor ya lo tomo. El servidor manda: se adopta su version.
      tree.sync = 'bloqueado';
      tree.server_id = out.tree.id;
      tree.codigo_visible = out.tree.codigo_visible;
      tree.estado = out.tree.estado;
      tree.base_updated_at = out.tree.updated_at;
      tree.conflicto = { servidor: out.tree, local: JSON.parse(JSON.stringify(tree.data)) };
      await store.putTree(tree);
      this.emit({ tipo: 'bloqueado', tree: tree });
      return out;
    }

    tree.server_id = out.tree.id;
    tree.codigo_visible = out.tree.codigo_visible;
    tree.estado = out.tree.estado;
    tree.base_updated_at = out.tree.updated_at;
    tree.error = null;
    tree.intentos = 0;
    await store.putTree(tree);

    var subidas = await this.subirFotos(tree);

    if (tree.quiere_enviar && ESTADOS_EDITABLES.indexOf(tree.estado) !== -1) {
      var env = await this.supabase.rpc('forest_submit_tree', { p_tree_id: tree.server_id });
      if (env.error) throw env.error;
      tree.estado = env.data.estado;
      tree.base_updated_at = env.data.updated_at;
      tree.quiere_enviar = false;
    }

    tree.sync = 'sincronizado';
    await store.putTree(tree);
    this.emit({ tipo: 'arbol-listo', tree: tree });
    return { status: 'ok', fotos: subidas };
  };

  Sync.prototype.subirFotos = async function (tree) {
    var fotos = await this.store.photosOf(tree.local_id);
    var subidas = 0;
    for (var i = 0; i < fotos.length; i++) {
      var f = fotos[i];
      if (f.subida || !f.blob) continue;
      var path = tree.server_id + '/' + f.tipo + '_' + f.id.slice(0, 8) + '.jpg';
      var up = await this.supabase.storage.from('forest-photos')
        .upload(path, f.blob, { contentType: 'image/jpeg', upsert: true });
      if (up.error) throw up.error;
      var reg = await this.supabase.rpc('forest_sync_photo', {
        p_tree_id: tree.server_id, p_tipo: f.tipo, p_storage_path: path, p_hash: f.hash,
      });
      if (reg.error) throw reg.error;
      f.subida = true;
      f.storage_path = reg.data.storage_path;
      await this.store.putPhoto(f);
      subidas++;
      this.emit({ tipo: 'foto-subida', tree: tree, foto: f });
    }
    return subidas;
  };

  // ------------------------------------------------------------ IA diferida

  /**
   * Resuelve las dos deudas que puede tener la IA de un registro:
   *  a) analisis nunca ejecutado (se capturo sin conexion), y
   *  b) analisis ya hecho en el telefono pero que todavia no llego al servidor,
   *     porque cuando se calculo el arbol aun no tenia identificador remoto.
   * Sin (b) la sugerencia se veia en el asistente y luego se perdia: el
   * supervisor la recibia como "No disponible".
   */
  Sync.prototype.procesarIaPendiente = async function () {
    var trees = await this.store.allTrees();
    var pend = trees.filter(function (t) {
      if (!t.server_id || !t.ai) return false;
      return t.ai.pendiente || (t.ai.result && !t.ai.guardada);
    });

    for (var i = 0; i < pend.length; i++) {
      var t = pend[i];
      try {
        // (b) ya hay resultado: solo falta subirlo.
        if (t.ai.result && !t.ai.pendiente) {
          await this.guardarPrediccion(t.server_id, t.ai.result);
          t.ai.guardada = true;
          await this.store.putTree(t);
          continue;
        }

        // (a) hay que analizarlo ahora.
        var fotos = await this.store.photosOf(t.local_id);
        var imgs = [];
        for (var j = 0; j < fotos.length; j++) {
          if (fotos[j].blob) imgs.push(await blobABase64(fotos[j].blob));
        }
        if (!imgs.length) {
          t.ai.pendiente = false;
          await this.store.putTree(t);
          continue;
        }
        var r = await this.reconocer(imgs);
        // Se guarda en el servidor ANTES de marcarlo como resuelto: si esta
        // llamada falla, el registro sigue en la lista y se reintenta.
        await this.guardarPrediccion(t.server_id, r);
        t.ai = { pendiente: false, result: r, guardada: true };
        await this.store.putTree(t);
        this.emit({ tipo: 'ia-lista', tree: t });
      } catch (e) {
        console.warn('[sync] IA pendiente, se reintentara', e);
      }
    }
  };

  Sync.prototype.reconocer = async function (imagenes) {
    var s = await this.supabase.auth.getSession();
    var token = s.data.session && s.data.session.access_token;
    var res = await fetch(this.supabaseUrl + '/functions/v1/forest-ai-recognize', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + token,
        'apikey': this.supabaseKey,
      },
      body: JSON.stringify({ images: imagenes }),
    });
    if (!res.ok) throw new Error('El servicio de reconocimiento respondio ' + res.status);
    return res.json();
  };

  Sync.prototype.guardarPrediccion = function (serverId, r) {
    return this.supabase.rpc('forest_save_ai_prediction', {
      p_tree_id: serverId,
      p_provider: r.provider, p_model_version: r.modelVersion,
      p_common_name: r.commonName, p_scientific_name: r.scientificName,
      p_confidence: r.confidence, p_alternatives: r.alternatives || [],
      p_visible_characteristics: r.visibleCharacteristics || [],
      p_requires_human_review: true, p_warnings: r.warnings || [],
    });
  };

  // ------------------------------------------------------------ conflictos

  /** Adopta la version del servidor y descarta la local (queda en auditoria). */
  Sync.prototype.resolverConServidor = async function (tree) {
    var srv = tree.conflicto && tree.conflicto.servidor;
    if (!srv) throw new Error('Este registro no tiene un conflicto pendiente.');
    await this.supabase.rpc('forest_log_sync_event', {
      p_tree_id: srv.id, p_accion: 'conflicto_resuelto_servidor',
      p_comentario: 'Version local descartada: ' + JSON.stringify(tree.conflicto.local),
    });
    var fusion = desdeServidor(srv, null);
    fusion.local_id = tree.local_id;
    fusion.ai = tree.ai;
    await this.store.putTree(fusion);
    return fusion;
  };

  /** Reenvia la version local forzando, siempre que el servidor lo permita. */
  Sync.prototype.resolverConLocal = async function (tree) {
    var srv = tree.conflicto && tree.conflicto.servidor;
    if (!srv) throw new Error('Este registro no tiene un conflicto pendiente.');
    await this.supabase.rpc('forest_log_sync_event', {
      p_tree_id: srv.id, p_accion: 'conflicto_resuelto_local',
      p_comentario: 'Se conserva la version capturada en el dispositivo',
    });
    tree.base_updated_at = srv.updated_at;
    tree.conflicto = null;
    tree.sync = 'cola';
    await this.store.putTree(tree);
    return this.enviarArbol(tree, { forzar: true });
  };

  /** Aplica una mezcla campo a campo elegida por la persona. */
  Sync.prototype.resolverCombinando = async function (tree, datosElegidos) {
    var srv = tree.conflicto && tree.conflicto.servidor;
    if (!srv) throw new Error('Este registro no tiene un conflicto pendiente.');
    await this.supabase.rpc('forest_log_sync_event', {
      p_tree_id: srv.id, p_accion: 'conflicto_resuelto_combinado',
      p_comentario: 'Combinacion elegida: ' + JSON.stringify(datosElegidos),
    });
    tree.data = Object.assign({}, tree.data, datosElegidos);
    tree.base_updated_at = srv.updated_at;
    tree.conflicto = null;
    tree.sync = 'cola';
    await this.store.putTree(tree);
    return this.enviarArbol(tree, { forzar: true });
  };

  // ------------------------------------------------------------ utilidades

  function blobABase64(blob) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(String(fr.result).split(',')[1]); };
      fr.onerror = function () { reject(fr.error); };
      fr.readAsDataURL(blob);
    });
  }

  function mensaje(err) {
    if (!err) return 'Error desconocido.';
    if (err.message) return err.message;
    return String(err);
  }

  /** Arranca los disparadores automaticos: reconexion, periodico y Background Sync. */
  Sync.prototype.autoarranque = function () {
    var self = this;
    window.addEventListener('online', function () {
      self.emit({ tipo: 'conexion', online: true });
      self.sincronizar();
    });
    window.addEventListener('offline', function () {
      self.emit({ tipo: 'conexion', online: false });
    });

    setInterval(async function () {
      if (!navigator.onLine || self.corriendo) return;
      var r = await self.resumen();
      if (r.enCola > 0) self.sincronizar({ descargar: false });
    }, 60000);

    if (navigator.serviceWorker) {
      navigator.serviceWorker.addEventListener('message', function (e) {
        if (e.data && e.data.type === 'forestal-sync-now') self.sincronizar();
      });
      navigator.serviceWorker.ready.then(function (reg) {
        if (reg.sync) reg.sync.register('forestal-sync').catch(function () { /* iOS no lo soporta */ });
      }).catch(function () { /* sin service worker no pasa nada, quedan los otros disparadores */ });
    }
  };

  window.ForestalSync = Sync;
  window.ForestalSync.CAMPOS = CAMPOS;
  window.ForestalSync.ESTADOS_EDITABLES = ESTADOS_EDITABLES;
})();
