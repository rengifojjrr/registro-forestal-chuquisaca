/*
 * Iconos SVG en linea — reemplazo local de Material Symbols.
 *
 * Por que: Material Symbols resuelve cada icono por ligadura tipografica, y
 * todos los nombres comparten las mismas letras, asi que no se puede recortar
 * la fuente a los iconos que usamos (el cierre de ligaduras arrastra los 6.591
 * glifos, 3,9 MB). Con SVG en linea el mismo juego de iconos ocupa ~6 KB y no
 * depende de ninguna red.
 *
 * Compatibilidad: el markup existente NO cambia. Un MutationObserver sustituye
 * cada <span class="material-symbols-outlined">nombre</span> por su SVG, tanto
 * en el HTML inicial como en todo lo que se genere despues con innerHTML.
 */
(function () {
  'use strict';

  var P = {
    add: '<path d="M12 5v14M5 12h14"/>',
    add_circle: '<circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/>',
    admin_panel_settings: '<path d="M12 3 5 5.8v5.4c0 4.3 3 7.6 7 8.8 4-1.2 7-4.5 7-8.8V5.8z"/><circle cx="12" cy="10" r="2.1"/><path d="M8.6 16.2c.7-1.4 2-2.1 3.4-2.1s2.7.7 3.4 2.1"/>',
    archive: '<path d="M3 6.5h18v3H3z"/><path d="M4.8 9.5V19h14.4V9.5"/><path d="M10 13h4"/>',
    arrow_back: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
    arrow_forward: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    cancel: '<circle cx="12" cy="12" r="9"/><path d="M9.2 9.2l5.6 5.6M14.8 9.2l-5.6 5.6"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    check_circle: '<circle cx="12" cy="12" r="9"/><path d="M8 12.4l2.6 2.6L16 9.6"/>',
    chevron_right: '<path d="M9.5 5l7 7-7 7"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    cloud_done: '<path d="M7 18h10a3.5 3.5 0 0 0 .5-6.96A5.5 5.5 0 0 0 6.8 10.2 3.9 3.9 0 0 0 7 18z"/><path d="M9.6 14.2l1.8 1.8 3.4-3.6"/>',
    cloud_off: '<path d="M7.6 18H17a3.5 3.5 0 0 0 1.9-6.4M15.6 8.7A5.5 5.5 0 0 0 7.4 9.9"/><path d="M6.6 10.5A3.9 3.9 0 0 0 7 18"/><path d="M3.5 3.5l17 17"/>',
    cloud_sync: '<path d="M7 17.5h8.5a3.5 3.5 0 0 0 .5-6.96A5.5 5.5 0 0 0 5.8 9.7 3.9 3.9 0 0 0 6 17.5z"/><path d="M9.2 13.4a2.9 2.9 0 0 1 5-1.5"/><path d="M14.6 10.4v1.8h-1.8"/>',
    cloud_upload: '<path d="M7 18h10a3.5 3.5 0 0 0 .5-6.96A5.5 5.5 0 0 0 6.8 10.2 3.9 3.9 0 0 0 7 18z"/><path d="M12 20v-6.4M9.7 15.9 12 13.6l2.3 2.3"/>',
    compare_arrows: '<path d="M3 9h11M11 5.6 14.4 9 11 12.4"/><path d="M21 15H10M13 11.6 9.6 15 13 18.4"/>',
    dashboard: '<path d="M4 4h6v6H4zM14 4h6v4h-6zM14 12h6v8h-6zM4 14h6v6H4z"/>',
    delete: '<path d="M4.5 7h15M9.5 7V5h5v2"/><path d="M6.5 7l1 12.5h9L17.5 7"/><path d="M10.5 10.5v6M13.5 10.5v6"/>',
    done_all: '<path d="M2.5 12.6 6 16l7.5-8.5"/><path d="M10 16l1.2 1.2L21.5 6"/>',
    download: '<path d="M12 3.5v11M8 11l4 4 4-4"/><path d="M4.5 19.5h15"/>',
    edit: '<path d="M4 20h4L19.2 8.8l-4-4L4 16z"/><path d="M14.4 5.6l4 4"/>',
    error: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.2M12 16.2v.2"/>',
    expand_more: '<path d="M5 9l7 7 7-7"/>',
    fact_check: '<path d="M4 5.5h16v13H4z"/><path d="M7.2 9.4h3M7.2 12.6h3M7.2 15.4h3"/><path d="M13.4 9.4h3.6M13.4 12.6h3.6M13.4 15.4h3.6"/>',
    filter_list: '<path d="M4 6.5h16M7 12h10M10 17.5h4"/>',
    folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    forest: '<path d="M12 3 7 11h3l-3.5 5.5h11L14 11h3z"/><path d="M12 16.5V21"/>',
    group: '<circle cx="9" cy="8.5" r="3"/><path d="M2.5 19.5c0-3.2 2.9-5.2 6.5-5.2s6.5 2 6.5 5.2"/><path d="M16 6.2a3 3 0 0 1 0 5.8"/><path d="M17.5 14.9c2.4.6 4 2.2 4 4.6"/>',
    help: '<circle cx="12" cy="12" r="9"/><path d="M9.6 9.6a2.5 2.5 0 0 1 4.8.8c0 1.7-2.4 2-2.4 3.6"/><path d="M12 16.8v.2"/>',
    history: '<path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1"/><path d="M3.5 4.5v4h4"/><path d="M12 7.5v5l3.2 2"/>',
    home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5.5 9.5V20h13V9.5"/>',
    hourglass_top: '<path d="M6.5 3.5h11M6.5 20.5h11"/><path d="M7.5 3.5v3.2c0 2.4 4.5 3.4 4.5 5.3s-4.5 2.9-4.5 5.3v3.2"/><path d="M16.5 3.5v3.2c0 2.4-4.5 3.4-4.5 5.3s4.5 2.9 4.5 5.3v3.2"/>',
    inbox: '<path d="M4 5.5h16v13H4z"/><path d="M4 13.5h4.2a3.8 3.8 0 0 0 7.6 0H20"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.8v.2"/>',
    login: '<path d="M10 4.5H5.5v15H10"/><path d="M14 8l4 4-4 4M18 12H9"/>',
    logout: '<path d="M14 4.5H5.5v15H14"/><path d="M17 8l4 4-4 4M21 12h-9"/>',
    map: '<path d="M9 5 3 7v12l6-2 6 2 6-2V5l-6 2-6-2z"/><path d="M9 5v12M15 7v12"/>',
    more_horiz: '<circle cx="5.5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="18.5" cy="12" r="1.4"/>',
    my_location: '<circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r="8.2"/><path d="M12 1.8v2.6M12 19.6v2.6M1.8 12h2.6M19.6 12h2.6"/>',
    nature_people: '<path d="M15 3.5 10.5 11h3l-3 4.5h9L16.5 11h3z"/><path d="M15 15.5v5"/><circle cx="5.5" cy="8.5" r="2"/><path d="M5.5 12v8.5M3 14.5h5"/>',
    park: '<path d="M12 3 7.5 10.5h3L7 16h10l-3.5-5.5h3z"/><path d="M12 16v5"/>',
    photo_camera: '<path d="M4 8h3l1.5-2h7L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="3.4"/>',
    place: '<path d="M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11z"/><circle cx="12" cy="10" r="2.5"/>',
    qr_code_2: '<path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4z"/><path d="M14 14h2.2v2.2H14zM17.8 17.8H20V20h-2.2zM14 17.8h2.2V20H14zM17.8 14H20v2.2h-2.2z"/>',
    refresh: '<path d="M20.5 12a8.5 8.5 0 1 1-2.5-6"/><path d="M20.5 3.5v5h-5"/>',
    save: '<path d="M4.5 4.5h11.5L19.5 8v11.5h-15z"/><path d="M8 4.5v5h7v-5"/><path d="M8 19.5v-6h8v6"/>',
    schedule: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5.3l3.2 2"/>',
    science: '<path d="M9.5 3.5v6L4.8 17.6A2 2 0 0 0 6.5 20.5h11a2 2 0 0 0 1.7-2.9L14.5 9.5v-6"/><path d="M8.5 3.5h7"/><path d="M7.2 14.5h9.6"/>',
    search: '<circle cx="11" cy="11" r="6.2"/><path d="M15.6 15.6 20 20"/>',
    shield: '<path d="M12 3.2 5 6v5.4c0 4.4 3 7.7 7 9 4-1.3 7-4.6 7-9V6z"/>',
    send: '<path d="M21 4 3 11l7.2 2.8L13 21z"/><path d="M21 4 10.2 13.8"/>',
    storage: '<ellipse cx="12" cy="6" rx="7.5" ry="3"/><path d="M4.5 6v12c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3V6"/><path d="M4.5 12c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3"/>',
    straighten: '<path d="M2.5 8.5h19v7h-19z"/><path d="M6.5 8.5v3M10 8.5v4M13.5 8.5v3M17 8.5v4"/>',
    sync: '<path d="M20.5 12a8.5 8.5 0 0 1-14.4 6.1"/><path d="M3.5 12a8.5 8.5 0 0 1 14.4-6.1"/><path d="M17.5 2.2v3.9h-3.9M6.5 21.8v-3.9h3.9"/>',
    sync_problem: '<path d="M20.5 12a8.5 8.5 0 0 1-14.4 6.1"/><path d="M3.5 12a8.5 8.5 0 0 1 14.4-6.1"/><path d="M17.5 2.2v3.9h-3.9M6.5 21.8v-3.9h3.9"/><path d="M12 8.5v3.4M12 15v.2"/>',
    tune: '<path d="M3.5 7h11M18 7h2.5M3.5 17h5M12 17h8.5"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>',
    verified: '<path d="m12 2.6 2.3 2 3-.2.6 3 2.4 1.9-1.3 2.7 1.3 2.7-2.4 1.9-.6 3-3-.2-2.3 2-2.3-2-3 .2-.6-3-2.4-1.9L5 12.3 3.7 9.6l2.4-1.9.6-3 3 .2z"/><path d="M9.2 12.2l2 2 3.6-3.9"/>',
    view_agenda: '<path d="M4 4.5h16v6H4zM4 13.5h16v6H4z"/>',
    view_list: '<path d="M3.5 6.5h3v3h-3zM3.5 14.5h3v3h-3z"/><path d="M9.5 8h11M9.5 16h11"/>',
    visibility: '<path d="M2.2 12S6 6.2 12 6.2 21.8 12 21.8 12 18 17.8 12 17.8 2.2 12 2.2 12z"/><circle cx="12" cy="12" r="3"/>',
    warning: '<path d="M12 3.6 2.2 20.4h19.6z"/><path d="M12 10v4.2M12 17.4v.2"/>',
    wifi_off: '<path d="M3.5 3.5l17 17"/><path d="M2.5 9.2a15 15 0 0 1 4.2-2.6M12 5.2a15 15 0 0 1 9.5 4"/><path d="M5.8 12.6a10 10 0 0 1 2.4-1.6M15.8 11a10 10 0 0 1 2.4 1.6"/><path d="M9.2 16a5 5 0 0 1 5.6 0"/><path d="M12 19.5v.2"/>',
  };

  // Alias: nombres de Material Symbols que no tienen dibujo propio aqui.
  var ALIAS = { done: 'check', clear: 'close', schedule_send: 'schedule', cached: 'refresh' };

  var NS = 'http://www.w3.org/2000/svg';

  function markup(name) {
    var key = ALIAS[name] || name;
    return P[key] || P.info;
  }

  /** Devuelve el SVG de un icono como texto, para usar dentro de plantillas. */
  function iconHtml(name, extraClass) {
    return '<svg class="ic' + (extraClass ? ' ' + extraClass : '') + '" viewBox="0 0 24 24" ' +
      'aria-hidden="true" focusable="false">' + markup(name) + '</svg>';
  }

  function build(name) {
    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'ic');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    svg.innerHTML = markup(name);
    return svg;
  }

  function upgrade(el) {
    var name = (el.textContent || '').trim();
    if (!name) return;
    var svg = build(name);
    var style = el.getAttribute('style');
    if (style) {
      // Los spans originales dimensionaban el icono con font-size; en SVG eso
      // no aplica, asi que se traduce a un tamano explicito.
      var fs = /font-size\s*:\s*([\d.]+)px/.exec(style);
      if (fs) style += ';width:' + fs[1] + 'px;height:' + fs[1] + 'px';
      svg.setAttribute('style', style);
    }
    el.classList.forEach(function (c) {
      if (c !== 'material-symbols-outlined') svg.classList.add(c);
    });
    el.replaceWith(svg);
  }

  function scan(root) {
    if (!root || root.nodeType !== 1) return;
    if (root.classList && root.classList.contains('material-symbols-outlined')) upgrade(root);
    var list = root.querySelectorAll ? root.querySelectorAll('.material-symbols-outlined') : [];
    for (var i = 0; i < list.length; i++) upgrade(list[i]);
  }

  function start() {
    scan(document.body);
    new MutationObserver(function (muts) {
      for (var i = 0; i < muts.length; i++) {
        var added = muts[i].addedNodes;
        for (var j = 0; j < added.length; j++) scan(added[j]);
      }
    }).observe(document.body, { childList: true, subtree: true });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }

  window.ForestalIcons = { html: iconHtml, names: Object.keys(P) };
})();
