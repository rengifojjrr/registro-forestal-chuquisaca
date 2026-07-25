/*
 * Piezas de interfaz compartidas por las tres apps.
 *
 * Sustituye alert()/confirm() por avisos y hojas modales que no bloquean el
 * hilo, y concentra el vocabulario visual del estado de sincronizacion para que
 * signifique lo mismo en registrador, supervisor y administrador.
 */
(function () {
  'use strict';

  var ic = function (n, cls) {
    return window.ForestalIcons ? window.ForestalIcons.html(n, cls) : '';
  };

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // ---------------------------------------------------------------- avisos

  function contenedorToasts() {
    var el = document.getElementById('fToasts');
    if (!el) {
      el = document.createElement('div');
      el.id = 'fToasts';
      document.body.appendChild(el);
    }
    return el;
  }

  var ICONO_TOAST = { ok: 'check_circle', err: 'error', warn: 'warning', info: 'info' };

  function toast(mensaje, tipo, ms) {
    tipo = tipo || 'info';
    var el = document.createElement('div');
    el.className = 'f-toast ' + tipo;
    el.setAttribute('role', tipo === 'err' ? 'alert' : 'status');
    el.innerHTML = ic(ICONO_TOAST[tipo] || 'info') + '<div>' + escapeHtml(mensaje) + '</div>';
    contenedorToasts().appendChild(el);
    setTimeout(function () {
      el.style.transition = 'opacity .25s';
      el.style.opacity = '0';
      setTimeout(function () { el.remove(); }, 260);
    }, ms || (tipo === 'err' ? 6000 : 3600));
    return el;
  }

  /**
   * Hoja modal de confirmacion. Devuelve una promesa con la opcion elegida
   * (o null si se cierra). Sustituye a confirm(), que en movil saca al usuario
   * del contexto y no permite explicar las consecuencias.
   */
  function preguntar(opts) {
    return new Promise(function (resolve) {
      var bg = document.createElement('div');
      bg.className = 'f-sheet-bg';
      var acciones = opts.acciones || [
        { id: true, texto: 'Continuar', clase: 'btn' },
        { id: null, texto: 'Cancelar', clase: 'btn outline' },
      ];
      bg.innerHTML =
        '<div class="f-sheet" role="dialog" aria-modal="true">' +
        '<h3>' + escapeHtml(opts.titulo || '') + '</h3>' +
        (opts.texto ? '<p class="hint">' + escapeHtml(opts.texto) + '</p>' : '') +
        (opts.html || '') +
        '<div class="f-sheet-actions">' +
        acciones.map(function (a, i) {
          return '<button type="button" class="' + (a.clase || 'btn') + '" data-i="' + i + '">' +
            escapeHtml(a.texto) + '</button>';
        }).join('') +
        '</div></div>';

      function cerrar(valor) {
        document.removeEventListener('keydown', onKey);
        bg.remove();
        resolve(valor);
      }
      function onKey(e) { if (e.key === 'Escape') cerrar(null); }

      bg.addEventListener('click', function (e) {
        if (e.target === bg) return cerrar(null);
        var b = e.target.closest('[data-i]');
        if (b) cerrar(acciones[Number(b.dataset.i)].id);
      });
      document.addEventListener('keydown', onKey);
      document.body.appendChild(bg);
      var primero = bg.querySelector('button');
      if (primero) primero.focus();
    });
  }

  function confirmar(titulo, texto, textoSi) {
    return preguntar({
      titulo: titulo,
      texto: texto,
      acciones: [
        { id: true, texto: textoSi || 'Sí, continuar', clase: 'btn' },
        { id: null, texto: 'Cancelar', clase: 'btn outline' },
      ],
    }).then(function (v) { return v === true; });
  }

  // ---------------------------------------------------------------- estado de sincronizacion

  var SYNC_TEXTO = {
    local: 'Solo en este teléfono',
    cola: 'En cola',
    enviando: 'Sincronizando',
    sincronizado: 'Sincronizado',
    conflicto: 'Necesita tu decisión',
    bloqueado: 'Lo tomó el supervisor',
    error: 'No se pudo enviar',
  };
  var SYNC_ICONO = {
    local: 'edit', cola: 'schedule', enviando: 'sync', sincronizado: 'cloud_done',
    conflicto: 'warning', bloqueado: 'info', error: 'sync_problem',
  };
  var SYNC_CLASE = {
    local: 'local', cola: 'cola', enviando: 'enviando', sincronizado: 'ok',
    conflicto: 'conflicto', bloqueado: 'local', error: 'conflicto',
  };

  /** Distintivo del estado de sincronizacion de un registro concreto. */
  function syncBadge(estado, opts) {
    opts = opts || {};
    var clase = SYNC_CLASE[estado] || 'local';
    var texto = SYNC_TEXTO[estado] || estado;
    var icono = SYNC_ICONO[estado] || 'info';
    return '<span class="f-sync-pill ' + clase + '" title="' + escapeHtml(texto) + '">' +
      ic(icono, estado === 'enviando' ? 'spin' : '') +
      (opts.soloIcono ? '' : escapeHtml(texto)) + '</span>';
  }

  /** Resumen global para la barra superior. */
  function syncPill(resumen, online) {
    if (!online) {
      var n = resumen.enCola;
      return '<span class="f-sync-pill cola">' + ic('cloud_off') +
        (n > 0 ? n + ' sin enviar' : 'Sin conexión') + '</span>';
    }
    if (resumen.conflictos > 0) {
      return '<span class="f-sync-pill conflicto">' + ic('warning') +
        resumen.conflictos + ' por decidir</span>';
    }
    if (resumen.enCola > 0) {
      return '<span class="f-sync-pill enviando">' + ic('sync', 'spin') +
        resumen.enCola + ' en cola</span>';
    }
    return '<span class="f-sync-pill ok">' + ic('cloud_done') + 'Al día</span>';
  }

  // ---------------------------------------------------------------- sesion sin conexion

  var DIAS_SESION_OFFLINE = 30;

  /**
   * Sin conexion no se puede validar el token contra el servidor. Se permite
   * seguir trabajando con la ultima sesion verificada, pero solo dentro de una
   * ventana acotada: un telefono perdido no queda abierto indefinidamente.
   */
  function sesionOfflineVigente(ultimaVerificacion) {
    if (!ultimaVerificacion) return false;
    var dias = (Date.now() - new Date(ultimaVerificacion).getTime()) / 86400000;
    return dias >= 0 && dias < DIAS_SESION_OFFLINE;
  }

  function diasRestantesSesion(ultimaVerificacion) {
    if (!ultimaVerificacion) return 0;
    var dias = (Date.now() - new Date(ultimaVerificacion).getTime()) / 86400000;
    return Math.max(0, Math.ceil(DIAS_SESION_OFFLINE - dias));
  }

  // ---------------------------------------------------------------- espacio

  function formatoBytes(n) {
    if (n == null) return '—';
    if (n < 1024) return n + ' B';
    if (n < 1048576) return (n / 1024).toFixed(0) + ' KB';
    if (n < 1073741824) return (n / 1048576).toFixed(1) + ' MB';
    return (n / 1073741824).toFixed(2) + ' GB';
  }

  // ---------------------------------------------------------------- barra de sin conexion

  function barraOffline() {
    var id = 'fOfflineBar';
    function pintar() {
      var existente = document.getElementById(id);
      if (navigator.onLine) {
        if (existente) existente.remove();
        return;
      }
      if (existente) return;
      var bar = document.createElement('div');
      bar.id = id;
      bar.className = 'f-offline-bar';
      bar.innerHTML = ic('cloud_off') +
        '<span>Sin conexión — puedes seguir trabajando, todo se guarda en el teléfono.</span>';
      var header = document.querySelector('header.appbar');
      if (header && header.parentNode) header.parentNode.insertBefore(bar, header.nextSibling);
      else document.body.insertBefore(bar, document.body.firstChild);
    }
    window.addEventListener('online', pintar);
    window.addEventListener('offline', pintar);
    pintar();
  }

  window.ForestalUI = {
    toast: toast,
    preguntar: preguntar,
    confirmar: confirmar,
    syncBadge: syncBadge,
    syncPill: syncPill,
    sesionOfflineVigente: sesionOfflineVigente,
    diasRestantesSesion: diasRestantesSesion,
    DIAS_SESION_OFFLINE: DIAS_SESION_OFFLINE,
    formatoBytes: formatoBytes,
    barraOffline: barraOffline,
    escapeHtml: escapeHtml,
    icon: ic,
    SYNC_TEXTO: SYNC_TEXTO,
  };
})();
