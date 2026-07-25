/*
 * Almacen local del Registro Forestal (IndexedDB).
 *
 * Dos bases separadas a proposito:
 *
 *  - forestal-ref-v1        Compartida por todo el dispositivo. Solo datos de
 *                           referencia publicos (catalogo de especies y sus
 *                           fotos). Si tres voluntarios usan el mismo telefono,
 *                           el catalogo se descarga una vez.
 *
 *  - forestal-u-<idUsuario> Una por persona. Sus arboles, sus fotos y su cola de
 *                           envio. El aislamiento es fisico, no un filtro por
 *                           columna: al cerrar sesion se puede borrar entera sin
 *                           tocar la del companero, y ningun error de programacion
 *                           puede cruzar datos entre voluntarios.
 *
 * No se usa localStorage: no admite binarios y se queda corto (~5 MB) para las
 * fotos de una jornada de campo.
 */
(function () {
  'use strict';

  var REF_DB = 'forestal-ref-v1';
  var REF_VERSION = 1;
  var USER_VERSION = 1;

  /** UUID v4. crypto.randomUUID no existe en Safari antiguo ni fuera de HTTPS. */
  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    var b = new Uint8Array(16);
    crypto.getRandomValues(b);
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    var h = [].map.call(b, function (x) { return x.toString(16).padStart(2, '0'); }).join('');
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
  }

  /** Referencia corta y legible para hablar del registro en campo antes de tener codigo oficial. */
  function refCorta(localId) {
    return 'L-' + localId.replace(/-/g, '').slice(0, 4).toUpperCase();
  }

  function open(name, version, upgrade) {
    return new Promise(function (resolve, reject) {
      var req = indexedDB.open(name, version);
      req.onupgradeneeded = function (e) { upgrade(req.result, e.oldVersion); };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
      req.onblocked = function () { reject(new Error('La base local esta bloqueada por otra pestana abierta.')); };
    });
  }

  function tx(db, stores, mode, fn) {
    return new Promise(function (resolve, reject) {
      var t = db.transaction(stores, mode);
      var out;
      t.oncomplete = function () { resolve(out); };
      t.onerror = function () { reject(t.error); };
      t.onabort = function () { reject(t.error || new Error('Transaccion cancelada.')); };
      try {
        out = fn(t);
      } catch (err) {
        try { t.abort(); } catch (e) { /* la transaccion ya estaba abortada */ }
        reject(err);
      }
    });
  }

  function wrap(req) {
    return new Promise(function (resolve, reject) {
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }

  // ---------------------------------------------------------------- base compartida

  function upgradeRef(db) {
    if (!db.objectStoreNames.contains('species')) db.createObjectStore('species', { keyPath: 'id' });
    if (!db.objectStoreNames.contains('assets')) db.createObjectStore('assets', { keyPath: 'url' });
    if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
  }

  var refPromise = null;
  function refDb() {
    if (!refPromise) refPromise = open(REF_DB, REF_VERSION, upgradeRef);
    return refPromise;
  }

  // ---------------------------------------------------------------- base por usuario

  function upgradeUser(db) {
    if (!db.objectStoreNames.contains('trees')) {
      var trees = db.createObjectStore('trees', { keyPath: 'local_id' });
      trees.createIndex('sync', 'sync', { unique: false });
      trees.createIndex('server_id', 'server_id', { unique: false });
    }
    if (!db.objectStoreNames.contains('photos')) {
      var photos = db.createObjectStore('photos', { keyPath: 'id' });
      photos.createIndex('tree_local_id', 'tree_local_id', { unique: false });
    }
    if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
  }

  var userDbs = {};
  function userDb(userId) {
    if (!userId) return Promise.reject(new Error('Falta el identificador de usuario.'));
    if (!userDbs[userId]) userDbs[userId] = open('forestal-u-' + userId, USER_VERSION, upgradeUser);
    return userDbs[userId];
  }

  // ---------------------------------------------------------------- API

  function Store(userId) {
    this.userId = userId;
  }

  Store.prototype._db = function () { return userDb(this.userId); };

  Store.prototype.putTree = async function (tree) {
    var db = await this._db();
    tree.updated_at = new Date().toISOString();
    await tx(db, ['trees'], 'readwrite', function (t) { t.objectStore('trees').put(tree); });
    return tree;
  };

  Store.prototype.getTree = async function (localId) {
    var db = await this._db();
    var row = await wrap(db.transaction('trees', 'readonly').objectStore('trees').get(localId));
    return row || null;
  };

  Store.prototype.allTrees = async function () {
    var db = await this._db();
    return wrap(db.transaction('trees', 'readonly').objectStore('trees').getAll());
  };

  Store.prototype.deleteTree = async function (localId) {
    var db = await this._db();
    var fotos = await this.photosOf(localId);
    return tx(db, ['trees', 'photos'], 'readwrite', function (t) {
      t.objectStore('trees').delete(localId);
      fotos.forEach(function (f) { t.objectStore('photos').delete(f.id); });
    });
  };

  Store.prototype.putPhoto = async function (photo) {
    var db = await this._db();
    await tx(db, ['photos'], 'readwrite', function (t) { t.objectStore('photos').put(photo); });
    return photo;
  };

  Store.prototype.photosOf = async function (treeLocalId) {
    var db = await this._db();
    return wrap(db.transaction('photos', 'readonly').objectStore('photos')
      .index('tree_local_id').getAll(treeLocalId));
  };

  Store.prototype.deletePhoto = async function (id) {
    var db = await this._db();
    return tx(db, ['photos'], 'readwrite', function (t) { t.objectStore('photos').delete(id); });
  };

  Store.prototype.getMeta = async function (key, fallback) {
    var db = await this._db();
    var row = await wrap(db.transaction('meta', 'readonly').objectStore('meta').get(key));
    return row ? row.value : fallback;
  };

  Store.prototype.setMeta = async function (key, value) {
    var db = await this._db();
    return tx(db, ['meta'], 'readwrite', function (t) {
      t.objectStore('meta').put({ key: key, value: value });
    });
  };

  /** Borra por completo los datos locales de este usuario en este dispositivo. */
  Store.prototype.wipe = async function () {
    var name = 'forestal-u-' + this.userId;
    if (userDbs[this.userId]) {
      (await userDbs[this.userId]).close();
      delete userDbs[this.userId];
    }
    return new Promise(function (resolve, reject) {
      var req = indexedDB.deleteDatabase(name);
      req.onsuccess = function () { resolve(); };
      req.onerror = function () { reject(req.error); };
      req.onblocked = function () { resolve(); };
    });
  };

  /**
   * Elimina del dispositivo solo lo ya confirmado por el servidor.
   * Nunca toca un registro con cambios sin enviar.
   */
  Store.prototype.liberarSincronizados = async function () {
    var trees = await this.allTrees();
    var liberados = 0;
    for (var i = 0; i < trees.length; i++) {
      var t = trees[i];
      if (t.sync !== 'sincronizado' || !t.server_id) continue;
      var fotos = await this.photosOf(t.local_id);
      var pendiente = fotos.some(function (f) { return !f.subida; });
      if (pendiente) continue;
      for (var j = 0; j < fotos.length; j++) {
        // Se conserva la ficha, se suelta el binario: es lo que ocupa espacio.
        if (fotos[j].blob) {
          fotos[j].blob = null;
          fotos[j].liberada = true;
          await this.putPhoto(fotos[j]);
          liberados++;
        }
      }
    }
    return liberados;
  };

  // ---------------------------------------------------------------- catalogo compartido

  var Ref = {
    async saveSpecies(list) {
      var db = await refDb();
      await tx(db, ['species', 'meta'], 'readwrite', function (t) {
        var s = t.objectStore('species');
        s.clear();
        list.forEach(function (sp) { s.put(sp); });
        t.objectStore('meta').put({ key: 'species_updated_at', value: new Date().toISOString() });
      });
    },
    async allSpecies() {
      var db = await refDb();
      return wrap(db.transaction('species', 'readonly').objectStore('species').getAll());
    },
    async speciesUpdatedAt() {
      var db = await refDb();
      var row = await wrap(db.transaction('meta', 'readonly').objectStore('meta').get('species_updated_at'));
      return row ? row.value : null;
    },
    async saveAsset(url, blob) {
      var db = await refDb();
      return tx(db, ['assets'], 'readwrite', function (t) {
        t.objectStore('assets').put({ url: url, blob: blob });
      });
    },
    async getAsset(url) {
      var db = await refDb();
      var row = await wrap(db.transaction('assets', 'readonly').objectStore('assets').get(url));
      return row ? row.blob : null;
    },
  };

  // ---------------------------------------------------------------- espacio

  async function espacio() {
    if (!navigator.storage || !navigator.storage.estimate) return null;
    var e = await navigator.storage.estimate();
    return { usado: e.usage || 0, disponible: e.quota || 0 };
  }

  /**
   * Pide al navegador que no desaloje estos datos.
   * Sin esto, el sistema puede borrar la cola de envio para liberar espacio.
   */
  async function persistir() {
    if (!navigator.storage || !navigator.storage.persist) return false;
    if (await navigator.storage.persisted()) return true;
    return navigator.storage.persist();
  }

  window.ForestalDB = {
    uuid: uuid,
    refCorta: refCorta,
    store: function (userId) { return new Store(userId); },
    ref: Ref,
    espacio: espacio,
    persistir: persistir,
  };
})();
