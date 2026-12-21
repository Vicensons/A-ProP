// A ProP · Panel técnico interactivo con datos de ejemplo
(function () {
  var root = document.getElementById('demo-panel');
  if (!root) return;

  var NS = 'http://www.w3.org/2000/svg';
  var IDEAL = 90;

  function rnd(a, b) { return Math.random() * (b - a) + a; }
  function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
  function shuffle(arr) { var a = arr.slice(); for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
  function num(v, d) { return v.toFixed(d || 0).replace('.', ','); }

  // Cada jugador tiene su perfil: así sus datos y comentarios son distintos
  var players = [
    { id: '07', name: 'Marc', pos: 'Base', skill: 0.50, angle: 90, bal: 94, range: [2, 7.6], foot: 'izquierda',
      strong: 'Tiro tras bote', weak: 'Cansancio al final de la sesión' },
    { id: '11', name: 'Álex', pos: 'Escolta', skill: 0.46, angle: 87, bal: 90, range: [3, 7.8], foot: 'derecha',
      strong: 'Triples desde la esquina', weak: 'Codo abierto en tiros rápidos' },
    { id: '04', name: 'Iván', pos: 'Alero', skill: 0.42, angle: 85, bal: 88, range: [2, 7.2], foot: 'izquierda',
      strong: 'Media distancia', weak: 'Aterriza más cargado en un pie' },
    { id: '15', name: 'Pau', pos: 'Ala-pívot', skill: 0.38, angle: 83, bal: 92, range: [1.5, 5], foot: 'derecha',
      strong: 'Equilibrio en el salto', weak: 'Ángulo de codo bajo' },
    { id: '21', name: 'Jordi', pos: 'Pívot', skill: 0.44, angle: 88, bal: 85, range: [1.2, 4], foot: 'izquierda',
      strong: 'Tiros cerca del aro', weak: 'Tiro libre irregular' }
  ];

  function zoneOf(d) { return d < 2.8 ? 'Zona' : d < 6.75 ? 'Media distancia' : 'Triple'; }

  function shot(p, fatigue) {
    var dist = rnd(p.range[0], p.range[1]);
    var angle = p.angle + rnd(-6, 6) - (fatigue || 0) * 3;
    var bal = Math.min(99, p.bal + rnd(-6, 5) - (fatigue || 0) * 4);
    var chance = p.skill + (17 - Math.abs(angle - IDEAL) * 3) / 100 + (bal - 90) / 200 - (dist - 4) * 0.035;
    var tries = 0, x, y;
    do { // evita que dos tiros caigan encima uno de otro
      var a = rnd(-Math.PI * 0.92, -Math.PI * 0.08);
      var r = 30 + dist * 34;
      x = Math.max(48, Math.min(552, 300 + Math.cos(a) * r));
      y = Math.max(92, Math.min(345, 66 - Math.sin(a) * r));
      tries++;
    } while (tries < 20 && p.shots && p.shots.some(function (s) { return Math.hypot(s.x - x, s.y - y) < 20; }));
    return { dist: dist, angle: angle, bal: bal, made: Math.random() < chance, x: x, y: y, zone: zoneOf(dist) };
  }
  players.forEach(function (p) {
    p.shots = [];
    for (var i = 0; i < 14; i++) p.shots.push(shot(p, i / 20));
  });

  var current = players[0];
  var view = 'live';
  var mapFilter = 'all';

  // ---------- selector de jugador ----------
  var sel = document.getElementById('app-player');
  players.forEach(function (p, i) {
    var o = document.createElement('option');
    o.value = i; o.textContent = '#' + p.id + ' · ' + p.name + ' (' + p.pos + ')';
    sel.appendChild(o);
  });
  sel.addEventListener('change', function () { current = players[+sel.value]; renderAll(); });

  // ---------- navegación ----------
  var titles = {
    live: ['Sesión en directo', 'Entrenamiento de tiro · Pabellón municipal'],
    players: ['Jugadores', 'Comparativa de la plantilla en la sesión de hoy'],
    reports: ['Informes', 'Lo que ha pasado en las últimas sesiones'],
    map: ['Mapa de tiro', 'Dónde lanza y con qué acierto en cada zona'],
    devices: ['Dispositivos', 'Estado de los sensores conectados']
  };
  function go(v) {
    view = v;
    root.querySelectorAll('.app-nav').forEach(function (b) { b.classList.toggle('on', b.dataset.view === v); });
    root.querySelectorAll('.view').forEach(function (s) { s.classList.toggle('on', s.dataset.view === v); });
    document.getElementById('app-title').textContent = titles[v][0];
    document.getElementById('app-sub').textContent = titles[v][1];
    renderAll();
    // si el panel ha quedado debajo del menú fijo de la web, lo recolocamos
    var top = root.getBoundingClientRect().top;
    if (top < 80 || top > window.innerHeight * 0.5) root.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  root.querySelectorAll('.app-nav').forEach(function (b) {
    b.addEventListener('click', function () { go(b.dataset.view); });
  });

  // ---------- utilidades ----------
  function stats(p, list) {
    list = list || p.shots;
    var n = list.length, m = 0, bal = 0, ang = 0;
    list.forEach(function (s) { if (s.made) m++; bal += s.bal; ang += s.angle; });
    return { n: n, m: m, pct: n ? Math.round(m / n * 100) : 0, bal: n ? Math.round(bal / n) : 0, ang: n ? Math.round(ang / n) : 0 };
  }
  function el(tag, attrs, parent) {
    var e = document.createElementNS(NS, tag);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  function setText(id, t, flash) {
    var e = document.getElementById(id);
    if (e.textContent !== t && flash) { e.classList.add('flash'); setTimeout(function () { e.classList.remove('flash'); }, 500); }
    e.textContent = t;
  }

  // ---------- vista: en directo ----------
  function renderLive(flash) {
    var s = stats(current);
    setText('k-acierto', s.pct + ' %', flash);
    document.getElementById('k-tiros').textContent = s.m + ' de ' + s.n + ' tiros';
    setText('k-apoyo', s.bal + ' %', flash);
    setText('k-lat', num(rnd(4.5, 8.5), 1) + ' ms', false);

    var svg = document.getElementById('chart');
    svg.innerHTML = '';
    var W = 560, H = 220, pad = 14;
    var last = current.shots.slice(-16);
    var min = 74, max = 104;
    function y(v) { return H - pad - (v - min) / (max - min) * (H - pad * 2); }
    el('rect', { x: 0, y: y(94), width: W, height: y(86) - y(94), fill: '#00C2FF', opacity: 0.07 }, svg);
    for (var g = 80; g <= 100; g += 10) {
      el('line', { x1: 0, x2: W, y1: y(g), y2: y(g), stroke: '#F3F4F6', 'stroke-width': 1 }, svg);
      var t = el('text', { x: 2, y: y(g) - 4, 'font-size': 11, fill: '#6B7280', 'font-family': 'Arial' }, svg); t.textContent = g + '°';
    }
    el('line', { x1: 0, x2: W, y1: y(IDEAL), y2: y(IDEAL), stroke: '#0B132B', 'stroke-width': 1.5, 'stroke-dasharray': '5 5' }, svg);
    var step = (W - 60) / Math.max(1, last.length - 1);
    var pts = last.map(function (sh, i) { return [40 + i * step, y(sh.angle)]; });
    el('polyline', { points: pts.map(function (p) { return p.join(','); }).join(' '), fill: 'none', stroke: '#00C2FF', 'stroke-width': 2.5, 'stroke-linejoin': 'round' }, svg);
    pts.forEach(function (p, i) {
      var made = last[i].made;
      var c = el('circle', { cx: p[0], cy: p[1], r: i === pts.length - 1 ? 7 : 5, fill: made ? '#00C2FF' : '#FFFFFF', stroke: made ? '#00C2FF' : '#0B132B', 'stroke-width': 2 }, svg);
      el('title', {}, c).textContent = 'Codo a ' + Math.round(last[i].angle) + '°, ' + (made ? 'metido' : 'fallado') + ' desde ' + num(last[i].dist, 1) + ' m';
    });
  }

  function feedText(p, sh) {
    var d = num(sh.dist, 1) + ' m', a = Math.round(sh.angle) + '°';
    var ok = [
      '#' + p.id + ' mete desde ' + d + ' con el codo a ' + a,
      'Canasta de ' + p.name + ' en ' + sh.zone.toLowerCase() + ' (' + d + ')',
      p.name + ' anota con buen apoyo: ' + Math.round(sh.bal) + ' %',
      'Tiro limpio de #' + p.id + ', suelta a ' + a
    ];
    var ko = [
      '#' + p.id + ' falla desde ' + d + ', codo a ' + a,
      p.name + ' falla en ' + sh.zone.toLowerCase() + ': apoyo al ' + Math.round(sh.bal) + ' %',
      (Math.abs(sh.angle - IDEAL) > 4 ? 'Codo fuera de rango en el fallo de ' : 'Fallo de ') + p.name + ' (' + a + ')',
      'Aro para #' + p.id + ' desde ' + d
    ];
    return pick(sh.made ? ok : ko);
  }
  function addFeed(p, sh) {
    var f = document.getElementById('feed');
    var s = document.createElement('span');
    if (sh.made) s.className = 'ok';
    s.textContent = feedText(p, sh);
    f.insertBefore(s, f.firstChild);
    while (f.children.length > 4) f.removeChild(f.lastChild);
  }

  // ---------- vista: jugadores ----------
  function renderPlayers() {
    var tb = document.getElementById('tbl-players');
    tb.innerHTML = '';
    var best = players.slice().sort(function (a, b) { return stats(b).pct - stats(a).pct; })[0];
    players.forEach(function (p, i) {
      var s = stats(p);
      var tr = document.createElement('tr');
      if (p === current) tr.className = 'sel';
      tr.innerHTML = '<td>#' + p.id + ' · ' + p.name + (p === best ? ' <span class="chip">Mejor de hoy</span>' : '') + '<br><small class="muted">' + p.pos + '</small></td>' +
        '<td>' + s.pct + ' %<span class="pbar"><i style="width:' + s.pct + '%"></i></span></td>' +
        '<td>' + s.bal + ' %</td><td>' + s.ang + '°</td>' +
        '<td><small class="good">' + p.strong + '</small><br><small class="muted">A mejorar: ' + p.weak.toLowerCase() + '</small></td>';
      tr.addEventListener('click', function () { current = p; sel.value = i; go('live'); });
      tb.appendChild(tr);
    });
  }

  // ---------- vista: informes ----------
  var sessionTypes = [
    { t: 'Entrenamiento de tiro', where: 'Pabellón municipal' },
    { t: 'Partido amistoso', where: 'Contra CB Paterna' },
    { t: 'Tiros libres tras esfuerzo', where: 'Circuito físico y 20 libres' },
    { t: 'Entrenamiento de equipo', where: 'Cinco contra cinco a media pista' },
    { t: 'Partido de liga', where: 'Contra CB Mislata' },
    { t: 'Sesión de recuperación', where: 'Carga baja y técnica de suelta' }
  ];
  var dates = ['Hoy', 'Martes 15', 'Domingo 13', 'Jueves 10', 'Lunes 7'];

  function comments(p, row, diff) {
    var good = [
      'El codo se mantuvo entre 88° y 92° en la mayoría de tiros. La mecánica de ' + p.name + ' es muy repetible.',
      'Muy buena sesión. Su punto fuerte (' + p.strong.toLowerCase() + ') sigue marcando la diferencia.',
      'El apoyo fue estable incluso en los últimos minutos: el cansancio no afectó al tiro.',
      'Sube ' + Math.abs(diff) + ' puntos respecto a la sesión anterior. Se nota el trabajo de suelta.'
    ];
    var bad = [
      'A partir del minuto 40 el apoyo se carga hacia la pierna ' + p.foot + '. Conviene revisar la fatiga.',
      p.weak + ': se repite el mismo patrón en ' + row.misses + ' de los fallos.',
      'Baja ' + Math.abs(diff) + ' puntos. Los fallos se concentran en ' + pick(['media distancia', 'los tiros tras pase', 'el lado derecho', 'los tiros con defensor cerca']) + '.',
      'Sesión irregular: el ángulo del codo cambió más de 10° entre tiros parecidos.'
    ];
    var flat = [
      'Sesión muy parecida a la anterior. Sin cambios importantes en apoyo ni en suelta.',
      'Datos estables. Buena base para empezar a trabajar: ' + p.weak.toLowerCase() + '.',
      'Rendimiento constante de principio a fin, sin bajones por cansancio.'
    ];
    return diff >= 4 ? good : diff <= -4 ? bad : flat;
  }

  function renderReports() {
    var box = document.getElementById('reports');
    box.innerHTML = '';
    var s = stats(current);
    var types = shuffle(sessionTypes);
    var rows = dates.map(function (d, i) {
      var pct = i === 0 ? s.pct : Math.max(25, Math.min(90, s.pct + Math.round(rnd(-14, 6)) - i * 2));
      var n = Math.round(rnd(18, 42));
      return { d: d, type: types[i], pct: pct, bal: Math.max(72, Math.min(98, s.bal + Math.round(rnd(-6, 4)))), n: n, misses: Math.round(n * (1 - pct / 100)) };
    });
    var used = {};
    rows.forEach(function (row, i) {
      var older = rows[i + 1];
      var diff = older ? row.pct - older.pct : 0;
      var tag = !older ? ['Primera', 'flat'] : diff >= 4 ? ['Mejora +' + diff, 'up'] : diff <= -4 ? ['Baja ' + diff, 'down'] : ['Estable', 'flat'];
      var all = comments(current, row, diff);
      var pool = all.filter(function (c) { return !used[c]; });
      var txt = !older ? 'Primera sesión con sensores. Sirve como punto de partida para comparar las siguientes.' : pick(pool.length ? pool : all);
      used[txt] = true;
      var spark = '';
      for (var k = 0; k < 10; k++) spark += (k * 9) + ',' + Math.max(2, Math.min(22, Math.round(22 - (row.pct / 100) * 16 - rnd(-5, 5)))) + ' ';
      var r = document.createElement('div');
      r.className = 'report' + (i === 0 ? ' open' : '');
      r.innerHTML = '<div><b>' + row.d + ' · ' + row.type.t + '</b><small>' + row.type.where + ' · ' + row.n + ' tiros</small></div>' +
        '<div><span class="val">' + row.pct + ' %</span><br><small>Tiros metidos</small></div>' +
        '<div><svg class="spark" viewBox="0 0 81 24"><polyline points="' + spark + '" fill="none" stroke="#00C2FF" stroke-width="2"/></svg><small>Apoyo igual ' + row.bal + ' %</small></div>' +
        '<span class="trend ' + tag[1] + '">' + tag[0] + '</span>' +
        '<div class="report-detail">' + txt + '</div>';
      r.addEventListener('click', function () { r.classList.toggle('open'); });
      box.appendChild(r);
    });
  }

  // ---------- vista: mapa de tiro ----------
  function renderMap() {
    var svg = document.getElementById('court');
    svg.innerHTML = '';
    var g = el('g', { fill: 'none', stroke: '#3B4C82', 'stroke-width': 2 }, svg);
    el('rect', { x: 30, y: 20, width: 540, height: 380 }, g);
    el('rect', { x: 230, y: 20, width: 140, height: 190 }, g);
    el('circle', { cx: 300, cy: 210, r: 60 }, g);
    el('path', { d: 'M70 20 V110 A250 250 0 0 0 530 110 V20' }, g);
    el('path', { d: 'M276 52 H324', stroke: '#FFFFFF', 'stroke-width': 3 }, svg);
    el('circle', { cx: 300, cy: 66, r: 12, fill: 'none', stroke: '#00C2FF', 'stroke-width': 3 }, svg);

    var info = document.getElementById('map-info');
    var list = current.shots.filter(function (sh) { return mapFilter === 'all' || (mapFilter === 'made') === sh.made; });
    list.forEach(function (sh) {
      var c = el('circle', { cx: sh.x, cy: sh.y, r: 8, class: 'shot-dot', fill: sh.made ? '#00C2FF' : '#0B132B', stroke: sh.made ? '#00C2FF' : '#FFFFFF', 'stroke-width': 2.5 }, svg);
      c.addEventListener('mouseenter', function () {
        var off = Math.abs(sh.angle - IDEAL);
        var tip = sh.made
          ? (off <= 3 ? 'Suelta casi perfecta.' : sh.bal > 92 ? 'Entra gracias a un apoyo muy equilibrado.' : 'Entra, aunque la mecánica se puede pulir.')
          : (off > 4 ? 'El codo se abre ' + Math.round(off) + '° respecto al ideal.' : sh.bal < 88 ? 'Cae desequilibrado hacia la pierna ' + current.foot + '.' : sh.dist > 6 ? 'Le falta fuerza de salto a esta distancia.' : 'Mecánica correcta: puede ser la defensa o mala suerte.');
        info.innerHTML = '<b>' + (sh.made ? 'Tiro metido' : 'Tiro fallado') + ' · ' + sh.zone + '</b>' +
          '<dl><dt>Distancia</dt><dd>' + num(sh.dist, 1) + ' m</dd>' +
          '<dt>Codo</dt><dd>' + Math.round(sh.angle) + '°</dd>' +
          '<dt>Apoyo igual</dt><dd>' + Math.round(sh.bal) + ' %</dd></dl>' +
          '<p class="tip">' + tip + '</p>';
      });
    });

    var zones = ['Zona', 'Media distancia', 'Triple'];
    document.getElementById('map-zones').innerHTML = zones.map(function (z) {
      var zs = stats(current, current.shots.filter(function (s) { return s.zone === z; }));
      return '<div class="zone"><span>' + z + '</span><b>' + (zs.n ? zs.pct + ' %' : '–') + '</b><small>' + zs.m + ' de ' + zs.n + ' tiros</small></div>';
    }).join('');
  }
  root.querySelectorAll('.map-filter button').forEach(function (b) {
    b.addEventListener('click', function () {
      mapFilter = b.dataset.f;
      root.querySelectorAll('.map-filter button').forEach(function (x) { x.classList.toggle('on', x === b); });
      renderMap();
    });
  });

  // ---------- vista: dispositivos ----------
  var devs = null;
  function renderDevices() {
    if (!devs) {
      devs = [];
      players.forEach(function (p) {
        devs.push({ name: 'Plantilla izquierda', who: p, batt: Math.round(rnd(55, 98)), sig: Math.round(rnd(3, 5)), on: true, extra: Math.round(rnd(180, 420)) + ' pisadas hoy' });
        devs.push({ name: 'Plantilla derecha', who: p, batt: Math.round(rnd(50, 96)), sig: Math.round(rnd(3, 5)), on: true, extra: Math.round(rnd(180, 420)) + ' pisadas hoy' });
        devs.push({ name: 'Parche del brazo', who: p, batt: Math.round(rnd(20, 95)), sig: Math.round(rnd(1, 5)), on: Math.random() > 0.2, extra: p.shots.length + ' tiros registrados' });
      });
      devs.push({ name: 'Toalla de análisis', who: null, batt: 81, sig: 4, on: true, extra: '12 usos hoy' });
      devs.push({ name: 'Nodo Edge del pabellón', who: null, batt: 100, sig: 5, on: true, extra: 'CPU al 23 % y 41 °C', node: true });
    }
    var box = document.getElementById('devices');
    box.innerHTML = '';
    devs.filter(function (d) { return !d.who || d.who === current; }).forEach(function (d) {
      var low = !d.node && d.batt < 35;
      var bars = '';
      for (var k = 1; k <= 5; k++) bars += '<i class="' + (k <= d.sig && d.on ? 'on' : '') + '" style="height:' + (k * 3 + 2) + 'px"></i>';
      var x = document.createElement('div');
      x.className = 'device' + (low ? ' warn' : '');
      x.innerHTML = '<div class="dev-head"><b>' + d.name + '</b><span class="sig" title="Cobertura">' + bars + '</span></div>' +
        '<small>' + (d.who ? 'Jugador #' + d.who.id + ' · ' + d.who.name : 'Compartido por el equipo') + ' · ' + d.extra + '</small>' +
        '<div class="row2"><span class="status' + (d.on ? '' : ' off') + '">' + (d.on ? 'Conectado' : 'Sin señal, reintentando') + '</span>' +
        '<span>' + (d.node ? 'Enchufado' : 'Batería ' + d.batt + ' %') + '</span>' +
        '<div class="batt"><i style="width:' + d.batt + '%"></i></div></div>' +
        (low ? '<p class="dev-warn">Batería baja: cárgalo antes del próximo entrenamiento.</p>' : '');
      box.appendChild(x);
    });
  }

  function renderAll(flash) {
    if (view === 'live') renderLive(flash);
    if (view === 'players') renderPlayers();
    if (view === 'reports') renderReports();
    if (view === 'map') renderMap();
    if (view === 'devices') renderDevices();
  }

  // ---------- simulación en directo ----------
  // Ritmo real de una sesión de tiro: un lanzamiento cada 8-14 s
  // (recoger el rebote, volver a la posición, prepararse y tirar).
  function nextShot() {
    var p = Math.random() < 0.7 ? current : pick(players);
    var sh = shot(p, Math.min(1, p.shots.length / 40));
    p.shots.push(sh);
    if (p.shots.length > 40) p.shots.shift();
    if (view === 'live' && p === current) { addFeed(p, sh); renderLive(true); }
    else if (view === 'players') renderPlayers();
    setTimeout(nextShot, rnd(8000, 14000));
  }
  setTimeout(nextShot, rnd(5000, 8000));
  // La latencia sí se mide de forma continua.
  setInterval(function () {
    if (view === 'live') setText('k-lat', num(rnd(4.5, 8.5), 1) + ' ms', false);
  }, 3000);

  renderAll();
})();
