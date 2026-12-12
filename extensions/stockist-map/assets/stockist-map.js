/* Stockist map: storefront block. Reads the store's list from the app proxy and draws the list and the map. */
(function () {
  var root = document.querySelector('.stk[data-src]');
  if (!root || root.getAttribute('data-ready')) return;
  root.setAttribute('data-ready', '1');
  // Block settings arrive as JSON beside the block; older pages and tests may still use data- attributes.
  var cfg = {};
  try { var ce = document.getElementById(root.getAttribute('data-config') || ''); if (ce) cfg = JSON.parse(ce.textContent) || {}; } catch (e) { cfg = {}; }
  var opt = function (k, d) {
    var v = cfg[k.replace(/-/g, '_')];
    if (v == null || v === '') v = root.getAttribute('data-' + k);
    return v == null || v === '' ? d : v;
  };
  var on = function (k) { return cfg[k] !== false; };
  var ONE = String(opt('noun-one', 'stockist')), MANY = String(opt('noun-many', 'stockists'));
  var SERIF = '"Stk Serif",Georgia,"Times New Roman",serif', SANS = '"Stk Sans",-apple-system,"Segoe UI",Helvetica,Arial,sans-serif';
  var data = {}, ALL = [];
  var MILES = /^en-(US|GB|LR|MM)$/i.test(navigator.language || 'en-US');
  var STYLES = { light: 'positron', color: 'liberty', bright: 'bright', dark: 'dark', fiord: 'fiord' };
  var SHAPES = { badge: 1, marker: 1, ring: 1, diamond: 1, square: 1, heart: 1, star: 1 };
  // Map label fonts. The tile server only has Noto Sans, so the others come from the app's own glyph files.
  var GLYPHS = String(root.getAttribute('data-glyphs') || 'https://conniejxu.github.io/thestockist-admin/glyphs/{fontstack}/{range}.pbf');
  var MAPFONTS = { 'instrument-sans': 1, jost: 1, 'dm-sans': 1, montserrat: 1, 'josefin-sans': 1, inter: 1, 'instrument-serif': 1, 'cormorant-garamond': 1, 'playfair-display': 1, lora: 1, 'libre-baskerville': 1 };
  var DEM = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
  var HOME = '';

  var WANTMAP = !/\bstk--list-only\b/.test(root.className);
  var state = { q: '', kind: 'all', tag: '', place: '', here: null, near: null, radius: 0, picked: null };
  var BASE = String(root.getAttribute('data-src') || '').replace(/\/data\.json.*$/, '');
  var placeCache = {}, radiusEl = null, sawView = false, searchTimer = null;
  var map = null, mapReady = false, listEl, countEl, statusEl, inputEl, placeEl, pop = null, POP = { kind: 'dot', scale: 1, size: 7 };

  function h(tag, attrs) {
    var el = document.createElement(tag);
    if (attrs) for (var k in attrs) {
      var v = attrs[k];
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (var i = 2; i < arguments.length; i++) add(el, arguments[i]);
    return el;
  }
  function add(el, c) {
    if (c == null || c === false) return;
    if (Array.isArray(c)) { c.forEach(function (x) { add(el, x); }); return; }
    el.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
  }
  function nb(s) { // no single word alone on the last line
    var i = s.lastIndexOf(' ');
    return i > 0 ? s.slice(0, i) + '\xA0' + s.slice(i + 1) : s;
  }
  function fold(s) {
    return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  }
  function hay(s) {
    return s._hay || (s._hay = ' ' + fold([s.name, s.city, s.region, s.st, s.zip, s.country].join(' ')) + ' ');
  }
  function hasPin(s) { return s.kind === 'shop' && typeof s.lat === 'number' && typeof s.lon === 'number'; }
  function dist(a, s) {
    var R = 6371, p = Math.PI / 180;
    var dLat = (s.lat - a.lat) * p, dLon = (s.lon - a.lon) * p;
    var x = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(a.lat * p) * Math.cos(s.lat * p) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * R * Math.asin(Math.sqrt(x));
  }
  function distText(km) {
    var v = MILES ? km * 0.621371 : km, unit = MILES ? ' mi' : ' km';
    return (v < 10 ? v.toFixed(1) : String(Math.round(v))) + unit + ' away';
  }
  function place(s) {
    var line = [s.city, s.st || s.region].filter(Boolean).join(', ');
    if (s.zip && s.kind === 'shop' && s.address) line += ' ' + s.zip;
    return line;
  }
  function directions(s) {
    return 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent([s.name, s.address, s.city, s.st || s.region, s.zip, s.country].filter(Boolean).join(', '));
  }
  function host(u) { return String(u).replace(/^https?:\/\/(www\.)?/, '').replace(/\/.*$/, ''); }

  // ----- hours: read the store's own wording ("Tue to Sun, 10 to 6", "Mon-Fri 9am-5pm; Sat 10-4") into a week -----
  var DAYN = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'], DAYL = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  // Each state's main time zone, so "Open now" is about the shop's clock, not the shopper's.
  var TZ = { CT: 'New_York', DE: 'New_York', DC: 'New_York', FL: 'New_York', GA: 'New_York', IN: 'Indiana/Indianapolis', KY: 'New_York', ME: 'New_York', MD: 'New_York', MA: 'New_York', MI: 'Detroit', NH: 'New_York', NJ: 'New_York', NY: 'New_York', NC: 'New_York', OH: 'New_York', PA: 'New_York', RI: 'New_York', SC: 'New_York', VT: 'New_York', VA: 'New_York', WV: 'New_York',
    AL: 'Chicago', AR: 'Chicago', IL: 'Chicago', IA: 'Chicago', KS: 'Chicago', LA: 'Chicago', MN: 'Chicago', MS: 'Chicago', MO: 'Chicago', NE: 'Chicago', ND: 'Chicago', OK: 'Chicago', SD: 'Chicago', TN: 'Chicago', TX: 'Chicago', WI: 'Chicago',
    AZ: 'Phoenix', CO: 'Denver', ID: 'Boise', MT: 'Denver', NM: 'Denver', UT: 'Denver', WY: 'Denver', CA: 'Los_Angeles', NV: 'Los_Angeles', OR: 'Los_Angeles', WA: 'Los_Angeles', AK: 'Anchorage', HI: 'Pacific/Honolulu' };
  function parseHours(text) {
    var t = String(text || '').toLowerCase().replace(/[–—]/g, '-').replace(/\bnoon\b/g, '12pm').replace(/\bmidnight\b/g, '12am').replace(/\s+/g, ' ');
    if (!t || /appointment|varies|call|seasonal|by chance/.test(t)) return null;
    var D = '(sun|mon|tue|wed|thu|fri|sat)[a-z]*\\.?', T = '(\\d{1,2})(?:[:.](\\d{2}))?\\s*(am|pm|a\\.m\\.|p\\.m\\.|a|p)?';
    var re = new RegExp('(daily|every ?day|7 days(?: a week)?|weekdays|weekends)|' + D + '(?:\\s*(?:-|to|through|thru)\\s*' + D + ')?|' + T + '\\s*(?:-|to|until|till)\\s*' + T + '|(closed)', 'g');
    var week = [null, null, null, null, null, null, null], pending = [], any = false, m;
    var range = function (a, b) { var out = [], i = a; for (var n = 0; n < 7; n++) { out.push(i); if (i === b) break; i = (i + 1) % 7; } return out; };
    var dayIdx = function (s) { return DAYN.indexOf(s.slice(0, 3)); };
    while ((m = re.exec(t))) {
      if (m[1]) pending = pending.concat(/weekday/.test(m[1]) ? [1, 2, 3, 4, 5] : /weekend/.test(m[1]) ? [6, 0] : [0, 1, 2, 3, 4, 5, 6]);
      else if (m[2]) pending = pending.concat(m[3] ? range(dayIdx(m[2]), dayIdx(m[3])) : [dayIdx(m[2])]);
      else if (m[4]) {
        var mins = function (hh, mm, ap) { hh = +hh; mm = +(mm || 0); if (hh > 24 || mm > 59) return NaN; ap = (ap || '').charAt(0); if (ap === 'p' && hh < 12) hh += 12; if (ap === 'a' && hh === 12) hh = 0; return hh * 60 + mm; };
        var o = mins(m[4], m[5], m[6]), c = mins(m[7], m[8], m[9]);
        if (isNaN(o) || isNaN(c)) return null;
        if (!m[6] && +m[4] < 7) o += 720; // "1 to 6" means afternoon
        if (!m[9] && c <= o) c += 720; // "10 to 6" closes at 6 PM
        if (c <= o) c += 1440; // open past midnight
        (pending.length ? pending : [0, 1, 2, 3, 4, 5, 6]).forEach(function (d) { week[d] = [o, c]; });
        pending = []; any = true;
      } else if (m[10]) { pending.forEach(function (d) { week[d] = false; }); pending = []; }
    }
    if (!any) return null;
    // Days a range of days named nowhere are closed ("Tue to Sun, 10 to 6" closes Mondays).
    return week.map(function (x) { return x || false; });
  }
  function clock(min) {
    min = ((min % 1440) + 1440) % 1440;
    var hh = Math.floor(min / 60), mm = min % 60, ap = hh < 12 ? ' AM' : ' PM';
    hh = hh % 12 || 12;
    return hh + (mm ? ':' + (mm < 10 ? '0' : '') + mm : '') + ap;
  }
  function shopNow(s) {
    var zone = s.country && s.country !== 'United States' ? null : TZ[String(s.st || '').toUpperCase()];
    if (!zone) return null;
    try {
      var parts = new Intl.DateTimeFormat('en-US', { timeZone: zone.indexOf('/') > 0 ? zone : 'America/' + zone, weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(new Date());
      var g = function (k) { var p = parts.filter(function (x) { return x.type === k; })[0]; return p ? p.value : ''; };
      return { day: DAYL.indexOf(g('weekday')), min: (+g('hour') % 24) * 60 + +g('minute') };
    } catch (e) { return null; }
  }
  // "Open now · Closes 6 PM", "Closed · Opens Tue 10 AM", or null when the hours can't be read or the shop's clock isn't known.
  function openState(s) {
    var wk = s._wk === undefined ? (s._wk = parseHours(s.hours)) : s._wk;
    if (!wk) return null;
    var now = shopNow(s);
    if (!now || now.day < 0) return null;
    var y = wk[(now.day + 6) % 7];
    if (y && y[1] > 1440 && now.min < y[1] - 1440) return { open: true, text: 'Closes ' + clock(y[1]) };
    var td = wk[now.day];
    if (td && now.min >= td[0] && now.min < td[1]) return { open: true, text: (td[1] - now.min <= 60 ? 'Closes soon, ' : 'Closes ') + clock(td[1]) };
    if (td && now.min < td[0]) return { open: false, text: 'Opens ' + clock(td[0]) };
    for (var n = 1; n <= 7; n++) {
      var d = (now.day + n) % 7;
      if (wk[d]) return { open: false, text: 'Opens ' + (n === 1 ? 'tomorrow ' : DAYL[d] + ' ') + clock(wk[d][0]) };
    }
    return null;
  }
  function weekRows(wk, today) {
    var start = 1, rows = [];
    for (var i = 0; i < 7; i++) {
      var d = (start + i) % 7, v = wk[d];
      rows.push(h('li', d === today ? { class: 'is-today' } : null, h('span', { text: DAYL[d] }), h('span', { text: v ? clock(v[0]) + ' to ' + clock(v[1]) : 'Closed' })));
    }
    return rows;
  }
  function hoursEl(s) {
    var st = openState(s), wk = s._wk, now = wk ? shopNow(s) : null;
    if (!wk) return h('p', { class: 'stk-line stk-hours', text: s.hours });
    var sum = h('summary', null,
      st ? h('span', { class: 'stk-open' + (st.open ? ' is-open' : '') }, h('i', { 'aria-hidden': 'true' }), st.open ? 'Open now' : 'Closed') : h('span', { class: 'stk-open' }, 'Hours'),
      st ? h('span', { class: 'stk-open__next', text: st.text }) : null);
    return h('details', { class: 'stk-hours' }, sum, h('ul', { class: 'stk-week' }, weekRows(wk, now ? now.day : (new Date()).getDay())));
  }
  var ICON = {
    dir: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M8 1.5 14.5 8 8 14.5 1.5 8Z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="M6.2 9.4V7.6h3.4M8.4 6.2l1.4 1.4-1.4 1.4" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    web: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M1.8 8h12.4M8 1.8c1.8 1.7 2.6 3.8 2.6 6.2S9.8 12.5 8 14.2C6.2 12.5 5.4 10.4 5.4 8S6.2 3.5 8 1.8Z" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>',
    tel: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M5.6 2.2 3.4 2.6c-.6.9-.9 2-.6 3.2.9 3.6 3.8 6.5 7.4 7.4 1.2.3 2.3 0 3.2-.6l.4-2.2-2.6-1.2-1.2 1.2C8.4 9.8 6.2 7.6 5.6 6l1.2-1.2Z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>',
    ig: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><rect x="2" y="2" width="12" height="12" rx="3.4" fill="none" stroke="currentColor" stroke-width="1.3"/><circle cx="8" cy="8" r="2.7" fill="none" stroke="currentColor" stroke-width="1.3"/><circle cx="11.4" cy="4.6" r=".8" fill="currentColor"/></svg>',
    pin: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M8 14.5s4.8-4.4 4.8-8.1A4.8 4.8 0 0 0 3.2 6.4c0 3.7 4.8 8.1 4.8 8.1Z" fill="none" stroke="currentColor" stroke-width="1.3"/><circle cx="8" cy="6.4" r="1.7" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>',
    find: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle cx="7" cy="7" r="4.6" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="m10.4 10.4 3.6 3.6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>'
  };
  function icon(k) { var sp = h('span', { class: 'stk-ico' }); sp.innerHTML = ICON[k]; return sp; }

  // Counts for the store's reports (only when the store's plan includes them). Nothing about the shopper is sent.
  function track(t, extra) {
    if (!data.track || !BASE || !window.fetch) return;
    var b = { t: t };
    for (var k in (extra || {})) b[k] = extra[k];
    try { fetch(BASE + '/event', { method: 'POST', keepalive: true, headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).catch(function () {}); } catch (e) {}
  }
  function tapped(t, s) { return function () { track(t, { id: s.id }); }; }
  // A zip code or a town with no stockist in it still gets an answer: the closest ones.
  function lookup(q) {
    var key = fold(q);
    if (!BASE || !window.fetch || key.length < 3 || (BASE.charAt(0) === '/' && location.protocol === 'file:')) return Promise.resolve(null);
    if (key in placeCache) return Promise.resolve(placeCache[key]);
    return fetch(BASE + '/place.json?q=' + encodeURIComponent(q), { headers: { accept: 'application/json' } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { return (placeCache[key] = j && j.ok ? { lat: j.lat, lon: j.lon, label: j.label || q } : null); })
      .catch(function () { return null; });
  }
  function origin() { return state.here || (state.near && state.near.q === state.q ? state.near : null); }

  function groupOf(s) { return s.country === HOME || !s.country ? (s.region || s.country || '') : s.country; }
  function matches() {
    var words = fold(state.q).split(' ').filter(Boolean), from = origin();
    var out = ALL.filter(function (s) {
      if (state.kind === 'shop' && s.kind !== 'shop') return false;
      if (state.kind === 'online' && !(s.kind === 'online' || s.online)) return false;
      if (state.tag && !(s.tags || []).some(function (x) { return x.toLowerCase() === state.tag; })) return false;
      if (state.place && groupOf(s) !== state.place) return false;
      if (from && !state.here) return true; // sorted by distance from the place typed, not matched by its letters
      var t = hay(s);
      return words.every(function (w) { return t.indexOf(' ' + w) !== -1; });
    });
    if (from) {
      out.forEach(function (s) { s._d = hasPin(s) ? dist(from, s) : Infinity; });
      if (state.radius) out = out.filter(function (s) { return s._d <= state.radius; });
      out.sort(function (a, b) { return a._d - b._d || a._i - b._i; });
    } else {
      out.forEach(function (s) { s._d = null; });
      out.sort(function (a, b) { return a._i - b._i; });
    }
    return out;
  }

  // The ways to reach a stockist, as small buttons: directions first, then the shop's own site, Instagram, and phone.
  function actions(s) {
    var links = [];
    if (on('show_directions') && hasPin(s) && s.address) links.push(h('a', { href: directions(s), target: '_blank', rel: 'noopener', class: 'is-main', onclick: tapped('directions', s) }, icon('dir'), opt('t-directions', 'Directions')));
    if (on('show_website') && s.website) links.push(h('a', { href: s.website, target: '_blank', rel: 'noopener', onclick: tapped('website', s) }, icon('web'), s.kind === 'online' ? 'Shop ' + host(s.website) : opt('t-website', 'Website')));
    if (on('show_instagram') && s.instagram) links.push(h('a', { href: 'https://instagram.com/' + s.instagram, target: '_blank', rel: 'noopener', onclick: tapped('instagram', s) }, icon('ig'), 'Instagram'));
    if (on('show_phone') && s.phone) links.push(h('a', { href: 'tel:' + String(s.phone).replace(/[^0-9+]/g, ''), onclick: tapped('phone', s) }, icon('tel'), s.phone));
    return links;
  }
  function card(s) {
    var badges = [];
    if (on('show_badges') && s.kind === 'shop') badges.push(h('span', { class: 'stk-pill', text: opt('t-badge-shop', 'In store') }));
    if (on('show_badges') && (s.kind === 'online' || s.online)) badges.push(h('span', { class: 'stk-pill stk-pill--soft', text: opt('t-badge-online', 'Online') }));
    var links = actions(s);
    var photo = on('show_photo') && s.photo ? h('img', { class: 'stk-photo', src: s.photo, alt: '', loading: 'lazy', width: '72', height: '72' }) : null;
    if (photo) photo.onerror = function () { photo.remove(); };
    return h('li', { class: 'stk-card' + (photo ? ' has-photo' : '') + (state.picked === s._i ? ' is-picked' : ''), 'data-i': String(s._i) },
      photo,
      h('div', { class: 'stk-card__head' },
        hasPin(s)
          ? h('button', { type: 'button', class: 'stk-name', onclick: function () { pick(s, true); } }, s.name)
          : h('span', { class: 'stk-name', text: s.name }),
        h('span', { class: 'stk-pills' }, badges)),
      s._d != null && isFinite(s._d) ? h('p', { class: 'stk-dist', text: distText(s._d) }) : null,
      s.kind === 'shop' && s.address ? h('p', { class: 'stk-line', text: s.address.replace(/\s*\n\s*/g, ', ') }) : null,
      h('p', { class: 'stk-line', text: [place(s), s.country && s.country !== HOME ? s.country : ''].filter(Boolean).join(', ') }),
      on('show_hours') && s.hours ? hoursEl(s) : null,
      on('show_note') && s.note ? h('p', { class: 'stk-line stk-note', text: nb(s.note) }) : null,
      on('show_tags') && s.tags && s.tags.length ? h('p', { class: 'stk-tags' }, s.tags.map(function (t) { return h('span', { class: 'stk-tag', text: t }); })) : null,
      links.length ? h('p', { class: 'stk-links' }, links) : null);
  }

  function render() {
    var rows = matches();
    var shops = rows.filter(function (s) { return s.kind === 'shop'; }).length;
    var word = function (n) { return ' ' + (n === 1 ? ONE : MANY); };
    countEl.textContent = rows.length === ALL.length
      ? ALL.length + word(ALL.length)
      : rows.length + word(rows.length) + (shops && shops !== rows.length ? ', ' + shops + ' to visit' : '');
    listEl.innerHTML = '';
    if (!ALL.length) {
      add(listEl, h('li', { class: 'stk-empty' }, h('p', { text: nb('Our list of ' + MANY + ' is on its way. Please check back soon.') })));
    } else if (!rows.length) {
      add(listEl, h('li', { class: 'stk-empty' },
        h('p', { text: nb('No ' + MANY + ' match that yet. Try a nearby city or a state.') }),
        h('button', { type: 'button', class: 'stk-link', onclick: reset }, 'Show every ' + ONE)));
    } else if (origin() || state.q) {
      add(listEl, rows.map(card));
    } else {
      var group = null;
      rows.forEach(function (s) {
        var g = groupOf(s);
        if (g !== group) {
          group = g;
          if (g && on('show_groups')) add(listEl, h('li', { class: 'stk-group' }, h('h3', { text: g })));
        }
        add(listEl, card(s));
      });
    }
    if (radiusEl) radiusEl.hidden = !origin();
    drawPins(rows);
    return rows;
  }

  // MapLibre opens the compact credits on load; start them folded into the (i) button. Tapping (i) still opens them.
  function foldCredits(m) {
    var done = false;
    function f() {
      if (done) return;
      var a = m.getContainer().querySelector('.maplibregl-ctrl-attrib.maplibregl-compact-show');
      if (!a) return;
      a.classList.remove('maplibregl-compact-show');
      done = true;
      m.off('styledata', f); m.off('sourcedata', f); m.off('load', f);
    }
    m.on('styledata', f); m.on('sourcedata', f); m.on('load', f); f();
  }

  // ----- map: one GeoJSON source, grouped into clusters when zoomed out -----
  function initial(n) { var c = fold(String(n || '').replace(/^the\s+/i, '')).charAt(0).toUpperCase(); return /[A-Z0-9]/.test(c) ? c : '_'; }
  function features(rows) {
    return {
      type: 'FeatureCollection',
      features: rows.filter(hasPin).map(function (s) {
        return { type: 'Feature', id: s._i, properties: { i: s._i, name: s.name, L: initial(s.name) }, geometry: { type: 'Point', coordinates: [s.lon, s.lat] } };
      })
    };
  }
  function drawPins(rows) {
    if (!mapReady) return;
    map.getSource('stk').setData(features(rows));
    map.setFilter('stk-picked', ['==', ['get', 'i'], state.picked == null ? -1 : state.picked]);
  }
  function fit(rows, home) {
    if (!mapReady) return;
    var pins = rows.filter(hasPin);
    // First view: the country with the most stockists, so one far-away shop doesn't zoom the map out to the world.
    if (home && HOME) { var inHome = pins.filter(function (s) { return s.country === HOME; }); if (inHome.length) pins = inHome; }
    if (!pins.length) return;
    var from = origin();
    if (from) pins = pins.slice(0, 6);
    var b = new window.maplibregl.LngLatBounds();
    pins.forEach(function (s) { b.extend([s.lon, s.lat]); });
    if (from) b.extend([from.lon, from.lat]);
    map.fitBounds(b, { padding: 56, maxZoom: 13, duration: home ? 0 : 600 });
  }

  // A small card on the map for the picked stockist: name, address, open now, and the main ways to reach it.
  function closePop() { if (pop) { var p = pop; pop = null; p.remove(); } }
  function showPop(s, flying) {
    closePop();
    if (!mapReady || !window.maplibregl.Popup || !hasPin(s)) return;
    // A short map (phones) gets a compact card: name, open now, and directions, so it fits above the pin.
    var small = map.getContainer().clientHeight < 400;
    var st = on('show_hours') && s.hours ? openState(s) : null, acts = actions(s).slice(0, small ? 1 : 2);
    var el = h('div', { class: 'stk-pop' + (small ? ' stk-pop--small' : '') },
      h('p', { class: 'stk-pop__name', text: s.name }),
      s.address && !small ? h('p', { class: 'stk-pop__line', text: s.address.replace(/\s*\n\s*/g, ', ') }) : null,
      small ? null : h('p', { class: 'stk-pop__line', text: place(s) }),
      st ? h('p', { class: 'stk-open' + (st.open ? ' is-open' : '') }, h('i', { 'aria-hidden': 'true' }), (st.open ? 'Open now' : 'Closed') + ' · ' + st.text) : null,
      acts.length ? h('p', { class: 'stk-links' }, acts) : null);
    var off = POP.size + 8;
    if (POP.kind !== 'dot') {
      var im = map.getImage && (map.getImage('stk-pin-on') || map.getImage('stk-pin'));
      var tall = (im && im.data ? im.data.height / (im.pixelRatio || 2) : 30) * POP.scale * 1.3, half = tall / 2;
      // A marker stands on its point, so the card sits above its head, or beside or below it when there's no room above.
      off = POP.kind === 'marker'
        ? { bottom: [0, -tall - 4], top: [0, 6], left: [half, -half], right: [-half, -half], 'top-left': [half * .7, 2], 'top-right': [-half * .7, 2], 'bottom-left': [half * .7, -tall], 'bottom-right': [-half * .7, -tall], center: [0, 0] }
        : half + 6;
    }
    // Leave room above the pin for the card.
    if (!flying) {
      var pt = map.project([s.lon, s.lat]), box = map.getContainer();
      if (pt.y < 230 && box.clientHeight > 360) map.easeTo({ center: map.unproject([box.clientWidth / 2, box.clientHeight / 2 - (300 - pt.y)]), duration: 450 });
    }
    pop = new window.maplibregl.Popup({ offset: off, closeButton: true, closeOnClick: true, maxWidth: '290px', className: 'stk-popup', focusAfterOpen: false })
      .setLngLat([s.lon, s.lat]).setDOMContent(el).addTo(map);
  }
  function pick(s, fly) {
    state.picked = s._i;
    track('pick', { id: s.id });
    [].forEach.call(listEl.querySelectorAll('.stk-card'), function (c) { c.classList.toggle('is-picked', c.getAttribute('data-i') === String(s._i)); });
    if (mapReady) map.setFilter('stk-picked', ['==', ['get', 'i'], s._i]);
    if (mapReady && fly) map.flyTo({ center: [s.lon, s.lat], zoom: Math.max(map.getZoom(), 12.5), offset: [0, Math.round(map.getContainer().clientHeight * .3)], duration: 700 });
    showPop(s, fly);
    // On a phone the map sits above the list: bring it into view so the tap shows something.
    if (fly && mapReady) {
      var box = map.getContainer().getBoundingClientRect();
      if (box.bottom < 60 || box.top > window.innerHeight - 120) map.getContainer().scrollIntoView({ block: 'start', behavior: 'smooth' });
    }
    if (!fly) {
      var c = listEl.querySelector('.stk-card[data-i="' + s._i + '"]');
      if (c && c.scrollIntoView) c.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }

  function update() {
    closePop();
    var rows = render();
    fit(rows, !state.q && !origin() && state.kind === 'all' && !state.tag && !state.place);
    var q = state.q;
    clearTimeout(searchTimer);
    if (!q || state.here) return;
    if (rows.length || (state.near && state.near.q === q)) {
      searchTimer = setTimeout(function () { if (state.q === q) track('search', { q: q, n: state.near && state.near.q === q ? 0 : rows.length }); }, 1500);
      return;
    }
    // Nothing matches the letters typed: see if it is a place, and show the closest stockists to it.
    lookup(q).then(function (pl) {
      if (state.q !== q || state.here) return;
      if (!pl) { track('search', { q: q, n: 0 }); return; }
      state.near = { q: q, lat: pl.lat, lon: pl.lon, label: pl.label };
      statusEl.textContent = 'Closest to ' + pl.label + ' first.';
      track('search', { q: q, n: 0 });
      fit(render(), false);
    });
  }
  function reset() {
    state.q = ''; state.kind = 'all'; state.tag = ''; state.place = ''; if (placeEl) { placeEl.value = ''; placeEl.parentNode.classList.remove('is-on'); } state.here = null; state.near = null; state.radius = 0; state.picked = null;
    if (radiusEl) radiusEl.querySelector('select').value = '0';
    inputEl.value = '';
    setChips(); statusEl.textContent = ''; update();
  }
  function setChips() {
    [].forEach.call(root.querySelectorAll('.stk-chip'), function (c) {
      var lit = c.hasAttribute('data-tag') ? c.getAttribute('data-tag') === state.tag : c.getAttribute('data-kind') === state.kind;
      c.classList.toggle('is-on', lit); c.setAttribute('aria-pressed', lit ? 'true' : 'false');
    });
  }
  function nearMe(btn) {
    if (!navigator.geolocation) { statusEl.textContent = 'Location isn’t available in this browser.'; return; }
    btn.disabled = true; statusEl.textContent = 'Finding you…';
    navigator.geolocation.getCurrentPosition(function (p) {
      btn.disabled = false;
      state.here = { lat: p.coords.latitude, lon: p.coords.longitude };
      state.q = ''; state.near = null; inputEl.value = '';
      track('locate');
      if (state.kind === 'online') { state.kind = 'all'; setChips(); }
      statusEl.textContent = 'Closest to you first.';
      update();
    }, function () {
      btn.disabled = false;
      statusEl.textContent = nb('We couldn’t get your location. Try searching a city instead.');
    }, { timeout: 10000, maximumAge: 600000 });
  }

  // "Carry our line": a short form for shops. Each application waits for the store's OK before anything is listed.
  function applyBox() {
    var box = h('section', { class: 'stk-apply' });
    var open = function () {
      var f = {}, msg = h('p', { class: 'stk-status', role: 'status' });
      var inp = function (key, label, attrs, wide) {
        var a = { type: 'text', name: key, maxlength: '200' };
        for (var k in (attrs || {})) a[k] = attrs[k];
        var el = h(a.rows ? 'textarea' : 'input', a);
        f[key] = el;
        return h('label', { class: 'stk-field' + (wide ? ' stk-field--wide' : '') }, h('span', null, label), el);
      };
      var kind = h('select', { name: 'kind' }, h('option', { value: 'shop' }, 'A shop people can visit'), h('option', { value: 'online' }, 'Online or by appointment'));
      var street = inp('address', 'Street address', { autocomplete: 'street-address' }, true);
      kind.addEventListener('change', function () { street.hidden = kind.value !== 'shop'; });
      var trap = h('input', { type: 'text', name: 'company_url', tabindex: '-1', autocomplete: 'off', 'aria-hidden': 'true', class: 'stk-trap' });
      var send = h('button', { type: 'submit', class: 'stk-btn' }, opt('t-apply-send', 'Send application'));
      var form = h('form', { class: 'stk-form', novalidate: true, onsubmit: function (ev) {
        ev.preventDefault();
        var body = { kind: kind.value, company_url: trap.value };
        for (var k in f) body[k] = f[k].value.trim();
        if (!body.name || !body.city) { msg.textContent = 'Please add your shop’s name and city.'; return; }
        if (!/^\S+@\S+\.\S+$/.test(body.email)) { msg.textContent = 'Please add an email address we can reach you at.'; return; }
        send.disabled = true; msg.textContent = 'Sending…';
        fetch(BASE + '/apply', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
          .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) throw new Error(j.error || 'That couldn’t be sent. Please try again.'); }); })
          .then(function () {
            track('apply');
            box.innerHTML = '';
            add(box, [h('h3', { class: 'stk-apply__title', text: 'Thank you' }), h('p', { class: 'stk-line', text: nb('Your application is in. We’ll be in touch by email.') })]);
          })
          .catch(function (e) { send.disabled = false; msg.textContent = e.message; });
      } },
        inp('name', 'Shop name', { autocomplete: 'organization', maxlength: '120', required: true }),
        h('label', { class: 'stk-field' }, h('span', null, 'Kind of shop'), kind),
        street,
        inp('city', 'City', { autocomplete: 'address-level2', maxlength: '80', required: true }),
        inp('state', 'State or region', { autocomplete: 'address-level1', maxlength: '60' }),
        inp('zip', 'Zip or postal code', { autocomplete: 'postal-code', maxlength: '20' }),
        inp('country', 'Country', { autocomplete: 'country-name', maxlength: '60' }),
        inp('website', 'Website', { inputmode: 'url', maxlength: '300' }),
        inp('instagram', 'Instagram', { maxlength: '80' }),
        inp('person', 'Your name', { autocomplete: 'name', maxlength: '80' }),
        inp('email', 'Email', { type: 'email', autocomplete: 'email', required: true }),
        inp('message', 'Tell us about your shop', { rows: '3', maxlength: '600' }, true),
        trap,
        h('div', { class: 'stk-field--wide' }, send, msg));
      form.addEventListener('input', function () { if (!send.disabled) msg.textContent = ''; });
      box.innerHTML = '';
      add(box, [h('h3', { class: 'stk-apply__title', text: opt('t-apply', 'Want to carry our line?') }), form]);
      f.name.focus();
    };
    add(box, [h('h3', { class: 'stk-apply__title', text: opt('t-apply', 'Want to carry our line?') }),
      h('button', { type: 'button', class: 'stk-btn stk-btn--quiet', onclick: open }, opt('t-apply-btn', 'Apply to be a ' + ONE))]);
    return box;
  }
  // Tells search engines about each shop on the page.
  function markup() {
    var shops = ALL.filter(function (s) { return s.kind === 'shop' && s.address; }).slice(0, 200);
    if (!shops.length || !on('seo')) return;
    var list = shops.map(function (s, i) {
      var b = { '@type': 'LocalBusiness', name: s.name, address: { '@type': 'PostalAddress', streetAddress: s.address, addressLocality: s.city, addressRegion: s.st || s.region, postalCode: s.zip, addressCountry: s.country } };
      if (hasPin(s)) b.geo = { '@type': 'GeoCoordinates', latitude: s.lat, longitude: s.lon };
      if (s.website) b.url = s.website;
      if (s.phone) b.telephone = s.phone;
      if (s.photo) b.image = s.photo;
      return { '@type': 'ListItem', position: i + 1, item: b };
    });
    var el = document.createElement('script');
    el.type = 'application/ld+json';
    el.textContent = JSON.stringify({ '@context': 'https://schema.org', '@type': 'ItemList', itemListElement: list });
    document.head.appendChild(el);
  }

  function build() {
    inputEl = h('input', { type: 'search', placeholder: (function (t) { return t === 'City, state, or shop name' && window.innerWidth < 480 ? 'City or shop name' : t; })(opt('t-search', 'City, state, or shop name')), 'aria-label': 'Search ' + MANY, autocomplete: 'off', enterkeyhint: 'search' });
    var t = null;
    inputEl.addEventListener('input', function () {
      clearTimeout(t);
      t = setTimeout(function () { state.q = inputEl.value.trim(); state.here = null; state.near = null; statusEl.textContent = ''; update(); }, 180);
    });
    statusEl = h('p', { class: 'stk-status', role: 'status' });
    countEl = h('p', { class: 'stk-count' });
    // Place filter: a menu of the states (or regions) and countries in the list, shown once there are a few.
    var homeG = {}, awayG = {};
    ALL.forEach(function (s) { var g = groupOf(s); if (g) ((s.country === HOME || !s.country) ? homeG : awayG)[g] = true; });
    var nPlaces = Object.keys(homeG).length + Object.keys(awayG).length;
    if (on('show_place_filter') && nPlaces >= 3) {
      var optsOf = function (o) { return Object.keys(o).sort().map(function (g) { return h('option', { value: g }, g); }); };
      var away = Object.keys(awayG).length && Object.keys(homeG).length;
      placeEl = h('select', { class: 'stk-place', 'aria-label': 'Filter by place', onchange: function () { state.place = placeEl.value; placeEl.parentNode.classList.toggle('is-on', !!state.place); state.picked = null; update(); } },
        h('option', { value: '' }, opt('t-all-places', HOME === 'United States' ? 'All states' : 'All places')),
        away ? h('optgroup', { label: HOME || 'Home' }, optsOf(homeG)) : optsOf(homeG),
        away ? h('optgroup', { label: 'Other countries' }, optsOf(awayG)) : optsOf(awayG));
    }
    listEl = h('ul', { class: 'stk-list' });
    var hasShop = ALL.some(function (s) { return s.kind === 'shop'; });
    var hasOnline = ALL.some(function (s) { return s.kind === 'online' || s.online; });
    if (!on('show_count')) countEl.hidden = true;
    var chips = on('show_filters') && hasShop && hasOnline ? [['all', opt('t-all', 'All')], ['shop', opt('t-shops', 'Shops to visit')], ['online', opt('t-online', 'Order online')]].map(function (c) {
      return h('button', { type: 'button', class: 'stk-chip', 'data-kind': c[0], onclick: function () { state.kind = c[0]; setChips(); update(); } }, c[1]);
    }) : [];
    // The store's own filters, most used first.
    var tally = {}, label = {};
    ALL.forEach(function (s) { (s.tags || []).forEach(function (t) { var k = t.toLowerCase(); tally[k] = (tally[k] || 0) + 1; label[k] = label[k] || t; }); });
    var tagKeys = on('show_tag_filters') ? Object.keys(tally).sort(function (a, b) { return tally[b] - tally[a] || (a < b ? -1 : 1); }).slice(0, 12) : [];
    var tagChips = tagKeys.map(function (k) {
      return h('button', { type: 'button', class: 'stk-chip stk-chip--tag', 'data-tag': k, onclick: function () { state.tag = state.tag === k ? '' : k; setChips(); update(); } }, label[k]);
    });
    if (on('show_radius') && ALL.some(hasPin)) {
      var steps = [10, 25, 50, 100, 250], unit = MILES ? ' miles' : ' km';
      var sel = h('select', { 'aria-label': 'Distance' }, h('option', { value: '0' }, 'Any distance'), steps.map(function (n) { return h('option', { value: String(MILES ? n * 1.609344 : n) }, 'Within ' + n + unit); }));
      sel.addEventListener('change', function () { state.radius = Number(sel.value) || 0; fit(render(), false); });
      radiusEl = h('label', { class: 'stk-radius', hidden: true }, sel);
    }
    var eyebrow = opt('eyebrow', ''), head = opt('heading', ''), em = opt('heading-em', ''), intro = opt('intro', '');
    var hero = eyebrow || head || em || intro ? h('header', { class: 'stk-hero' },
      eyebrow ? h('p', { class: 'stk-eyebrow', text: eyebrow }) : null,
      head || em ? h('h2', { class: 'stk-title' }, head ? head + (em ? ' ' : '') : null, em ? h('em', null, em) : null) : null,
      intro ? h('p', { class: 'stk-lede', text: nb(intro) }) : null) : null;
    if (!ALL.some(hasPin)) root.classList.add('stk--nomap');
    var mapEl = h('div', { class: 'stk-map', role: 'region', 'aria-label': 'Map of ' + MANY });
    root._stkMapEl = mapEl;
    var searchForm = h('form', { class: 'stk-search', role: 'search', onsubmit: function (ev) { ev.preventDefault(); inputEl.blur(); } },
      on('show_search') ? h('label', { class: 'stk-find' }, icon('find'), inputEl) : null,
      on('show_locate') && ALL.some(hasPin) ? h('button', { type: 'button', class: 'stk-btn stk-btn--locate', title: opt('t-locate', 'Use my location'), 'aria-label': opt('t-locate', 'Use my location'), onclick: function (ev) { nearMe(ev.currentTarget); } }, icon('pin'), h('span', { text: opt('t-locate', 'Use my location') })) : null);
    add(root, [
      hero,
      h('div', { class: 'stk-tools' },
        searchForm.childNodes.length ? searchForm : null,
        chips.length || placeEl ? h('div', { class: 'stk-filters' }, chips.length ? h('div', { class: 'stk-seg', role: 'group', 'aria-label': 'Filter ' + MANY }, chips) : null, placeEl ? h('label', { class: 'stk-placewrap' }, placeEl) : null) : null,
        tagChips.length ? h('div', { class: 'stk-chips stk-chips--tags', role: 'group', 'aria-label': 'Filters' }, tagChips) : null,
        radiusEl,
        statusEl),
      h('div', { class: 'stk-body' },
        h('div', { class: 'stk-results' }, countEl, listEl),
        mapEl),
      data.apply && on('show_apply') && BASE ? applyBox() : null
    ]);
    setChips();
    render();
  }

  // ----- colors -----
  function rgb(c) {
    c = String(c || '').trim();
    var m = /^#([0-9a-f]{3})$/i.exec(c);
    if (m) c = '#' + m[1].replace(/./g, function (x) { return x + x; });
    m = /^#([0-9a-f]{6})/i.exec(c);
    if (m) return [parseInt(m[1].slice(0, 2), 16), parseInt(m[1].slice(2, 4), 16), parseInt(m[1].slice(4, 6), 16)];
    m = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i.exec(c);
    return m ? [+m[1], +m[2], +m[3]] : null;
  }
  function mix(a, b, t) { // t of b into a
    var x = rgb(a), y = rgb(b);
    if (!x || !y) return a;
    return 'rgb(' + x.map(function (v, i) { return Math.round(v + (y[i] - v) * t); }).join(',') + ')';
  }
  // "My colors": repaint a plain base map with the store's own land, water, road, and label colors.
  function recolor(c) {
    (map.getStyle().layers || []).forEach(function (l) {
      var key = (l.id + ' ' + (l['source-layer'] || '')).toLowerCase();
      var set = function (prop, v) { try { map.setPaintProperty(l.id, prop, v); } catch (e) {} };
      if (/^stk-/.test(l.id)) return;
      if (l.type === 'background') set('background-color', c.land);
      else if (l.type === 'fill') {
        if (/water|ocean|sea|lake|river/.test(key)) set('fill-color', c.water);
        else if (/building/.test(key)) set('fill-color', mix(c.land, c.label, 0.1));
        else if (/park|wood|grass|forest|landcover|green/.test(key)) set('fill-color', mix(c.land, c.label, 0.06));
        else set('fill-color', mix(c.land, c.label, 0.03));
        set('fill-outline-color', 'rgba(0,0,0,0)');
      } else if (l.type === 'line') {
        if (/water|river|stream|canal/.test(key)) set('line-color', c.water);
        else if (/boundary|admin|border/.test(key)) set('line-color', mix(c.land, c.label, 0.45));
        else if (/rail/.test(key)) set('line-color', mix(c.land, c.label, 0.22));
        else set('line-color', c.road);
      } else if (l.type === 'symbol') {
        set('text-color', c.label); set('text-halo-color', c.land); set('icon-opacity', 0);
      }
    });
  }
  // Markers drawn in the store's colors, so no image file is needed.
  // A small symbol inside the pin: paw, heart, star, dot, or a letter or two.
  function symbol(x, sym, color, cy, scale, letter) {
    x.save(); x.fillStyle = color; x.translate(24, cy); x.scale(scale, scale);
    if (sym === 'paw') {
      x.beginPath(); x.ellipse(0, 3.2, 6.6, 5.4, 0, 0, Math.PI * 2); x.fill();
      [[-6.6, -3.2, 2, 2.5], [-2.4, -7, 2, 2.6], [2.4, -7, 2, 2.6], [6.6, -3.2, 2, 2.5]].forEach(function (t) { x.beginPath(); x.ellipse(t[0], t[1], t[2], t[3], 0, 0, Math.PI * 2); x.fill(); });
    } else if (sym === 'heart') {
      x.beginPath(); x.moveTo(0, 7.5); x.bezierCurveTo(-9, 1.5, -8.5, -7.5, -3.6, -7.5); x.bezierCurveTo(-1.6, -7.5, -.4, -6, 0, -4.6);
      x.bezierCurveTo(.4, -6, 1.6, -7.5, 3.6, -7.5); x.bezierCurveTo(8.5, -7.5, 9, 1.5, 0, 7.5); x.fill();
    } else if (sym === 'star') {
      x.beginPath(); for (var i = 0; i < 10; i++) { var r = i % 2 ? 3.6 : 8.4, a = -Math.PI / 2 + i * Math.PI / 5; x[i ? 'lineTo' : 'moveTo'](r * Math.cos(a), r * Math.sin(a)); } x.closePath(); x.fill();
    } else if (sym === 'dot') {
      x.beginPath(); x.arc(0, 0, 4.6, 0, Math.PI * 2); x.fill();
    } else if (sym === 'letter') {
      var txt = String(letter || opt('pin-letter', '') || (data.store || '').replace(/^the\s+/i, '').charAt(0) || '').slice(0, 2);
      var fam = (getComputedStyle(root).getPropertyValue('--stk-head-font') || '').trim();
      if (!fam || fam === 'inherit') fam = getComputedStyle(root).fontFamily || 'Georgia, serif';
      x.font = (txt.length > 1 ? 19 : 27) + 'px ' + fam; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(txt, 0, 1);
    }
    x.restore();
  }
  function marker(shape, fill, ring, sym, symColor, letter) {
    var pinShape = shape === 'marker', w = 48, hgt = pinShape ? 64 : 48, cv = document.createElement('canvas');
    cv.width = w; cv.height = hgt;
    var x = cv.getContext('2d'), i;
    x.lineJoin = 'round'; x.lineWidth = 4; x.strokeStyle = ring; x.fillStyle = fill;
    x.beginPath();
    if (pinShape) {
      x.moveTo(24, 61); x.bezierCurveTo(17, 48, 4, 40, 4, 24); x.arc(24, 24, 20, Math.PI, 0, false); x.bezierCurveTo(44, 40, 31, 48, 24, 61);
    } else if (shape === 'ring') {
      x.arc(24, 24, 15, 0, Math.PI * 2);
    } else if (shape === 'badge') {
      x.arc(24, 24, 20, 0, Math.PI * 2);
    } else if (shape === 'diamond') {
      x.moveTo(24, 5); x.lineTo(43, 24); x.lineTo(24, 43); x.lineTo(5, 24);
    } else if (shape === 'square') {
      x.moveTo(13, 8); x.lineTo(35, 8); x.quadraticCurveTo(40, 8, 40, 13); x.lineTo(40, 35); x.quadraticCurveTo(40, 40, 35, 40);
      x.lineTo(13, 40); x.quadraticCurveTo(8, 40, 8, 35); x.lineTo(8, 13); x.quadraticCurveTo(8, 8, 13, 8);
    } else if (shape === 'heart') {
      x.moveTo(24, 42); x.bezierCurveTo(8, 31, 4, 22, 4, 16); x.bezierCurveTo(4, 4, 20, 3, 24, 14);
      x.bezierCurveTo(28, 3, 44, 4, 44, 16); x.bezierCurveTo(44, 22, 40, 31, 24, 42);
    } else { // star
      for (i = 0; i < 10; i++) {
        var r = i % 2 ? 9 : 20, a = -Math.PI / 2 + i * Math.PI / 5;
        x[i ? 'lineTo' : 'moveTo'](24 + r * Math.cos(a), 25 + r * Math.sin(a));
      }
    }
    x.closePath();
    if (shape === 'ring') { x.lineWidth = 11; x.strokeStyle = ring; x.stroke(); x.lineWidth = 6; x.strokeStyle = fill; x.stroke(); }
    else { x.fill(); x.stroke(); }
    var sy = sym && sym !== 'none' ? sym : '';
    if (pinShape && !sy) { x.beginPath(); x.arc(24, 24, 7, 0, Math.PI * 2); x.fillStyle = ring; x.fill(); }
    if (sy && shape !== 'ring') symbol(x, sy === 'initial' ? (letter === '_' ? 'dot' : 'letter') : sy, symColor || ring, shape === 'star' ? 26 : 24, shape === 'star' ? 0.62 : shape === 'heart' ? 0.8 : 1, letter);
    return x.getImageData(0, 0, w, hgt);
  }
  // Detail: "simple" keeps place names only, "bare" hides every label.
  function detail(level) {
    if (level !== 'simple' && level !== 'bare') return;
    (map.getStyle().layers || []).forEach(function (l) {
      if (l.type !== 'symbol' || /^stk-/.test(l.id)) return;
      var key = (l.id + ' ' + (l['source-layer'] || '')).toLowerCase();
      var keep = level === 'simple' && /place|country|state|city|town|continent|capital/.test(key) && !/poi/.test(key);
      if (!keep) try { map.setLayoutProperty(l.id, 'visibility', 'none'); } catch (e) {}
    });
  }
  // Scales a text-size value, whether it is a number, old-style stops, or a zoom curve.
  function scaleSize(v, s) {
    if (typeof v === 'number') return Math.round(v * s * 10) / 10;
    if (v && v.stops) return { base: v.base, stops: v.stops.map(function (x) { return [x[0], scaleSize(x[1], s)]; }) };
    if (Array.isArray(v) && (v[0] === 'interpolate' || v[0] === 'step')) {
      var out = v.slice(), i = v[0] === 'interpolate' ? 4 : 2;
      for (; i < out.length; i += 2) out[i] = typeof out[i] === 'number' ? scaleSize(out[i], s) : ['*', out[i], s];
      return out;
    }
    return v;
  }
  // The rest of the map choices: label font, case, size, and colors; roads, borders, parks, buildings, water names, and hills.
  function tune() {
    var font = String(opt('map-font', 'classic')), lcase = String(opt('map-label-case', 'soft')), s = Math.min(1.6, Math.max(0.6, (Number(opt('map-label-scale', 100)) || 100) / 100));
    var roads = String(opt('map-roads', 'show')), borders = String(opt('map-borders', 'show')), parks = String(opt('map-parks', 'show')), bldg = String(opt('map-buildings', 'show'));
    var waterNames = String(opt('map-water-names', 'hide')), hills = String(opt('map-terrain', 'off'));
    var text = opt('map-text', ''), halo = opt('map-halo', ''), want = String(cfg.map_style || root.getAttribute('data-map') || 'light');
    var calm = want === 'light' && !text && !data.map_style;
    var face = MAPFONTS[font] ? font.split('-').map(function (w) { return w.charAt(0).toUpperCase() + w.slice(1); }).join(' ') + ' Regular' : '';
    if (face && map.getStyle().glyphs && map.setGlyphs) try { map.setGlyphs(GLYPHS); } catch (e) { face = ''; }
    var layers = map.getStyle().layers || [], firstLabel = null;
    layers.forEach(function (l) {
      if (/^stk-/.test(l.id)) return;
      var key = (l.id + ' ' + (l['source-layer'] || '')).toLowerCase();
      var lay = function (p, v) { try { map.setLayoutProperty(l.id, p, v); } catch (e) {} };
      var pnt = function (p, v) { try { map.setPaintProperty(l.id, p, v); } catch (e) {} };
      var hide = function () { lay('visibility', 'none'); };
      var road = /transportation|highway|road|street|motorway|bridge|tunnel/.test(key) && !/rail|ferry|aeroway|runway/.test(key);
      if (l.type === 'symbol') {
        if (!firstLabel) firstLabel = l.id;
        if (/water_name|waterway|water-name|ocean|sea_label|lake_label/.test(key)) { if (waterNames !== 'show') return hide(); }
        if (road && roads === 'hide') return hide();
        if (!map.getLayoutProperty(l.id, 'text-field')) return;
        if (face) lay('text-font', [face]);
        var country = /country/.test(key), region = /state|province|region/.test(key) && !/statue/.test(key);
        var size = map.getLayoutProperty(l.id, 'text-size');
        if (lcase === 'soft' && country) { lay('text-transform', 'uppercase'); lay('text-letter-spacing', 0.2); size = ['interpolate', ['linear'], ['zoom'], 2, 9.5, 5, 12]; }
        else if (lcase === 'soft' && region) { lay('text-transform', 'uppercase'); lay('text-letter-spacing', 0.16); size = ['interpolate', ['linear'], ['zoom'], 3, 8.5, 7, 11]; }
        else if (lcase === 'asis' && (country || region)) { lay('text-transform', 'none'); lay('text-letter-spacing', 0.02); }
        if (size != null && (s !== 1 || lcase === 'soft')) lay('text-size', scaleSize(size, s));
        if (text) pnt('text-color', text);
        else if (calm) pnt('text-color', country ? '#8e8481' : region ? '#a89f9c' : '#5a514e');
        if (halo) pnt('text-halo-color', halo);
        if (text || halo || calm) { pnt('text-halo-width', 1.4); pnt('text-halo-blur', 0.4); }
      } else if (l.type === 'line') {
        if (/boundary|admin|border/.test(key)) { if (borders === 'hide') hide(); else if (borders === 'soft') pnt('line-opacity', 0.35); }
        else if (road) { if (roads === 'hide') hide(); else if (roads === 'soft') pnt('line-opacity', 0.4); }
      } else if (l.type === 'fill' || l.type === 'fill-extrusion') {
        if (/building/.test(key)) { if (bldg === 'hide') hide(); }
        else if (/park|wood|grass|forest|landcover|green|nature|scrub/.test(key)) { if (parks === 'hide') hide(); }
        else if (road && roads === 'hide') hide();
      }
    });
    if (hills === 'soft' || hills === 'strong') {
      var dark = /dark|fiord/.test(want);
      try {
        map.addSource('stk-dem', { type: 'raster-dem', tiles: [DEM], encoding: 'terrarium', tileSize: 256, maxzoom: 13,
          attribution: '<a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md" target="_blank" rel="noopener">Terrain: Mapzen and others</a>' });
        var under = null;
        layers.some(function (l) { var sl = l['source-layer'] || ''; if (l.type === 'symbol' || /^(water|transportation|boundary|building)$/.test(sl)) { under = l.id; return true; } return false; });
        map.addLayer({ id: 'stk-hills', type: 'hillshade', source: 'stk-dem',
          paint: { 'hillshade-exaggeration': hills === 'strong' ? 0.6 : 0.3, 'hillshade-shadow-color': dark ? '#000000' : (text || '#5a514e'),
            'hillshade-highlight-color': dark ? 'rgba(255,255,255,.15)' : '#ffffff', 'hillshade-accent-color': dark ? '#000000' : (text || '#5a514e') } }, under || undefined);
      } catch (e) {}
    }
    root.setAttribute('data-map-font', face || 'classic');
  }
  // The look saved in the app's Design tab. It wins over the theme editor's choices unless the block says otherwise.
  function applyDesign(d) {
    if (!d || typeof d !== 'object' || cfg.use_app_look === false) return;
    var k, c = root.classList, v = function (n, val) { root.style.setProperty(n, val); };
    for (k in d) cfg[k] = d[k];
    if (d.layout) { ['map-right', 'map-left', 'map-top', 'list-only'].forEach(function (x) { c.remove('stk--' + x); }); c.add('stk--' + d.layout); WANTMAP = d.layout !== 'list-only'; }
    if (d.phone_map) { ['above', 'below', 'hide'].forEach(function (x) { c.remove('stk--phone-' + x); }); c.add('stk--phone-' + d.phone_map); }
    if (d.align) c.toggle('stk--center', d.align === 'center');
    if (d.label_style) c.toggle('stk--plain', d.label_style === 'plain');
    if (d.card_style) { c.remove('stk--cards'); c.remove('stk--boxes'); if (d.card_style !== 'lines') c.add('stk--' + d.card_style); }
    if (d.type_style === 'signature') { c.add('stk--signature'); v('--stk-head-font', SERIF); v('--stk-head-weight', '400'); v('--stk-body-font', SANS); }
    else if (d.type_style === 'theme') { c.remove('stk--signature'); v('--stk-head-font', 'inherit'); v('--stk-body-font', 'inherit'); }
    var vars = { ink: '--stk-ink', bg: '--stk-bg', soft: '--stk-soft', accent: '--stk-accent', field: '--stk-field', button: '--stk-btn', button_text: '--stk-btn-ink' };
    for (k in vars) if (d[k]) v(vars[k], d[k]);
    if (d.radius != null) v('--stk-radius', d.radius + 'px');
    if (d.map_radius != null) v('--stk-map-radius', d.map_radius + 'px');
    if (d.map_height != null) v('--stk-map-h', d.map_height + 'px');
    if (d.heading_size != null) v('--stk-head-size', d.heading_size + 'px');
  }

  function startMap() {
    var gl = window.maplibregl;
    if (!gl || !WANTMAP || !ALL.some(hasPin)) return;
    var css = getComputedStyle(root);
    var ink = (css.getPropertyValue('--stk-ink') || '#1f1f1f').trim(), accent = (css.getPropertyValue('--stk-accent') || '#8a6f4d').trim();
    var pin = opt('pin', ink), ring = opt('pin-ring', '#fff'), cluster = opt('cluster', pin), clusterText = opt('cluster-text', '#fff');
    var size = Math.min(14, Math.max(5, Number(opt('pin-size', 7)) || 7));
    var PINIMG = null, PINON = null;
    var kind = String(opt('pin-style', 'dot')), want = String(cfg.map_style || root.getAttribute('data-map') || 'light');
    if (kind === 'dot' && String(opt('pin-symbol', 'none')) !== 'none') kind = 'badge';
    var style = data.map_style || 'https://tiles.openfreemap.org/styles/' + (STYLES[want] || 'positron');
    try {
      map = new gl.Map({ container: root._stkMapEl, style: style, center: [-96, 38.5], zoom: 2.6, attributionControl: { compact: true }, cooperativeGestures: true });
    } catch (e) { root.classList.add('stk--nomap'); return; }
    root.stkMap = map; // for developers who want to add to the map
    map.addControl(new gl.NavigationControl({ showCompass: false }), 'top-right');
    foldCredits(map);
    function layers(asImage) {
      map.addSource('stk', { type: 'geojson', data: features([]), cluster: true, clusterRadius: 38, clusterMaxZoom: 11 });
      map.addLayer({ id: 'stk-clusters', type: 'circle', source: 'stk', filter: ['has', 'point_count'],
        paint: { 'circle-color': cluster, 'circle-opacity': 0.92, 'circle-stroke-color': ring, 'circle-stroke-width': 2.5,
          'circle-radius': ['step', ['get', 'point_count'], 15, 10, 19, 40, 24, 150, 30] } });
      if (map.getStyle().glyphs) {
        map.addLayer({ id: 'stk-count', type: 'symbol', source: 'stk', filter: ['has', 'point_count'],
          layout: { 'text-field': ['get', 'point_count_abbreviated'], 'text-font': ['Noto Sans Bold'], 'text-size': 13, 'text-allow-overlap': true },
          paint: { 'text-color': clusterText } });
      }
      if (asImage) {
        var sym0 = String(opt('pin-symbol', 'none')), scale = size / 7 * (sym0 === 'letter' || sym0 === 'initial' ? 1.18 : 1); // letters need a little more room
        POP = { kind: kind === 'marker' ? 'marker' : 'icon', scale: scale, size: size };
        map.addLayer({ id: 'stk-pins', type: 'symbol', source: 'stk', filter: ['!', ['has', 'point_count']],
          layout: { 'icon-image': PINIMG || 'stk-pin', 'icon-anchor': kind === 'marker' ? 'bottom' : 'center', 'icon-size': scale, 'icon-allow-overlap': true } });
        map.addLayer({ id: 'stk-picked', type: 'symbol', source: 'stk', filter: ['==', ['get', 'i'], -1],
          layout: { 'icon-image': PINON || (map.hasImage('stk-pin-on') ? 'stk-pin-on' : 'stk-pin'), 'icon-anchor': kind === 'marker' ? 'bottom' : 'center', 'icon-size': scale * 1.3, 'icon-allow-overlap': true } });
      } else {
        POP = { kind: 'dot', scale: 1, size: size };
        map.addLayer({ id: 'stk-pins', type: 'circle', source: 'stk', filter: ['!', ['has', 'point_count']],
          paint: { 'circle-color': pin, 'circle-radius': size, 'circle-stroke-color': ring, 'circle-stroke-width': 2.5 } });
        map.addLayer({ id: 'stk-picked', type: 'circle', source: 'stk', filter: ['==', ['get', 'i'], -1],
          paint: { 'circle-color': opt('pin-on', accent), 'circle-radius': size + 3, 'circle-stroke-color': ring, 'circle-stroke-width': 3 } });
      }
      map.on('click', 'stk-pins', function (e) {
        var s = ALL[e.features[0].properties.i];
        if (s) pick(s, false);
      });
      map.on('click', 'stk-clusters', function (e) {
        var f = e.features[0];
        Promise.resolve(map.getSource('stk').getClusterExpansionZoom(f.properties.cluster_id)).then(function (z) {
          map.easeTo({ center: f.geometry.coordinates, zoom: z + 0.4 });
        }).catch(function () {});
      });
      ['stk-pins', 'stk-clusters'].forEach(function (id) {
        map.on('mouseenter', id, function () { map.getCanvas().style.cursor = 'pointer'; });
        map.on('mouseleave', id, function () { map.getCanvas().style.cursor = ''; });
      });
      mapReady = true;
      root.setAttribute('data-pins', asImage ? kind : 'dot');
      fit(render(), true);
    }
    map.on('load', function () {
      detail(String(opt('map-detail', 'full')));
      if (want === 'custom') recolor({ land: opt('map-land', '#f5f3ee'), water: opt('map-water', '#dce3e6'), road: opt('map-road', '#fff'), label: opt('map-label', '#6b6b6b') });
      try { tune(); } catch (e) {}
      var img = String(opt('pin-image', ''));
      if (SHAPES[kind]) {
        try { var sym = String(opt('pin-symbol', 'none')), symC = opt('pin-symbol-color', ring), onC = opt('pin-on', accent), onSym = opt('pin-on-symbol', symC), lite = function (c) { var m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(c || '')); if (!m) return false; var hx = m[1].length === 3 ? m[1].replace(/./g, '$&$&') : m[1], n = parseInt(hx, 16); return (0.299 * (n >> 16) + 0.587 * (n >> 8 & 255) + 0.114 * (n & 255)) > 200; }, onRing = lite(onC) && lite(ring) ? onSym : ring;
          // Letters are drawn with the heading font, so draw again once that font has loaded (a canvas skips text in a font still loading).
          var put = function (id, cv) { if (map.hasImage(id)) map.updateImage(id, cv); else map.addImage(id, cv, { pixelRatio: 2 }); };
          var paintPins = function () {
            if (sym === 'initial') {
              var seen = {};
              ALL.filter(hasPin).forEach(function (s) { var L = initial(s.name); if (seen[L]) return; seen[L] = 1;
                put('stk-pin-' + L, marker(kind, pin, ring, sym, symC, L)); put('stk-pin-on-' + L, marker(kind, onC, onRing, sym, onSym, L)); });
              PINIMG = ['concat', 'stk-pin-', ['get', 'L']]; PINON = ['concat', 'stk-pin-on-', ['get', 'L']];
              put('stk-pin', marker(kind, pin, ring, 'dot', symC));
            } else { put('stk-pin', marker(kind, pin, ring, sym, symC)); put('stk-pin-on', marker(kind, onC, onRing, sym, onSym)); }
          };
          paintPins();
          if ((sym === 'initial' || sym === 'letter') && document.fonts && document.fonts.load) {
            var fam = (getComputedStyle(root).getPropertyValue('--stk-head-font') || '').trim();
            if (fam && fam !== 'inherit') document.fonts.load('27px ' + fam, 'ABC').then(function () { try { paintPins(); map.triggerRepaint(); } catch (e) {} }, function () {});
          }
          layers(true); }
        catch (e) { layers(false); }
      } else if (kind === 'image' && img) {
        Promise.resolve(map.loadImage(img)).then(function (r) { map.addImage('stk-pin', r.data || r, { pixelRatio: 3 }); layers(true); })
          .catch(function () { layers(false); });
      } else layers(false);
    });
  }

  function start(d) {
    data = d || {};
    applyDesign(data.design);
    ALL = (data.stockists || []).map(function (s, i) { s._i = i; return s; });
    // The list arrives with the country that has the most stockists first.
    HOME = ALL.length && ALL[0].country ? ALL[0].country : '';
    root.innerHTML = '';
    // Links from elsewhere can open the map on a search or a filter: ?stk_q=chicago or ?stk_tag=gift shop
    try {
      var qs = new URLSearchParams(location.search);
      state.q = (qs.get('stk_q') || '').slice(0, 80).trim();
      var wantTag = (qs.get('stk_tag') || '').toLowerCase();
      if (wantTag && ALL.some(function (s) { return (s.tags || []).some(function (t) { return t.toLowerCase() === wantTag; }); })) state.tag = wantTag;
    } catch (e) {}
    build();
    if (state.q && inputEl) { inputEl.value = state.q; update(); }
    markup();
    if (!sawView) { sawView = true; track('view'); }
    if (!WANTMAP || !ALL.some(hasPin)) return;
    if (window.maplibregl) { startMap(); return; }
    var css = h('link', { rel: 'stylesheet', href: opt('map-css', '') });
    var js = h('script', { src: opt('map-js', '') });
    js.onload = startMap;
    js.onerror = function () { root.classList.add('stk--nomap'); };
    document.head.appendChild(css); document.head.appendChild(js);
  }

  var payload = root.getAttribute('data-payload'); // previews and tests
  if (payload) {
    var d = {};
    try { d = JSON.parse(decodeURIComponent(escape(atob(payload)))); } catch (e) {}
    start(d);
  } else {
    fetch(root.getAttribute('data-src'), { headers: { accept: 'application/json' } })
      .then(function (r) { if (!r.ok) throw new Error('load'); return r.json(); })
      .then(start)
      .catch(function () {
        root.innerHTML = '';
        add(root, h('p', { class: 'stk-line', text: nb('Our list couldn’t load just now. Please refresh the page to try again.') }));
      });
  }
})();
