// A ProP · interacción mínima, sin dependencias
(function () {
  // Menú móvil
  var btn = document.querySelector('.menu-btn');
  var nav = document.querySelector('.nav');
  if (btn && nav) {
    btn.addEventListener('click', function () {
      var open = nav.classList.toggle('open');
      btn.setAttribute('aria-expanded', open);
    });
    nav.querySelectorAll('a').forEach(function (a) {
      a.addEventListener('click', function () { nav.classList.remove('open'); });
    });
  }

  // Aparición al hacer scroll
  // Solo animamos si la página está visible (en segundo plano el contenido sale directamente)
  if (document.visibilityState === 'visible') document.documentElement.classList.add('js');
  var els = Array.prototype.slice.call(document.querySelectorAll('.reveal'));
  function reveal() {
    var h = window.innerHeight || document.documentElement.clientHeight;
    els = els.filter(function (el) {
      if (el.getBoundingClientRect().top < h * 0.92) { el.classList.add('in'); return false; }
      return true;
    });
    if (!els.length) window.removeEventListener('scroll', reveal);
  }
  window.addEventListener('scroll', reveal, { passive: true });
  window.addEventListener('resize', reveal);
  reveal();

  // Panel del hero: métricas de demostración que se mueven
  // Cada tiro lo hace un jugador distinto; los valores cambian poco a poco.
  var metrics = document.querySelectorAll('[data-metric]');
  var heroShot = document.querySelector('.hero-shot');
  if (metrics.length && heroShot) {
    var squad = [
      { n: '07', name: 'Marc, base', bal: [90, 97], ang: [87, 94], jump: [1.8, 2.2], sweat: [20, 30], skill: 0.62 },
      { n: '11', name: 'Álex, escolta', bal: [88, 95], ang: [85, 93], jump: [1.9, 2.3], sweat: [24, 36], skill: 0.55 },
      { n: '04', name: 'Iván, alero', bal: [85, 93], ang: [82, 91], jump: [1.7, 2.1], sweat: [28, 42], skill: 0.47 },
      { n: '15', name: 'Pau, ala-pívot', bal: [84, 92], ang: [80, 90], jump: [1.6, 2.0], sweat: [22, 34], skill: 0.44 },
      { n: '21', name: 'Jordi, pívot', bal: [86, 94], ang: [83, 92], jump: [1.6, 1.9], sweat: [18, 28], skill: 0.52 }
    ];
    var kinds = ['Lanza un tiro libre', 'Tira desde media distancia', 'Lanza un triple desde la esquina', 'Tira tras bote', 'Lanza un triple frontal', 'Entra a canasta y tira'];
    var keys = ['bal', 'ang', 'jump', 'sweat', 'lat'];
    var cur = metrics.length ? Array.prototype.map.call(metrics, function (m) { return parseFloat(m.querySelector('b').textContent); }) : [];
    var el = function (id) { return document.getElementById(id); };
    var turn = 0, shotNo = 1, last = -1;
    var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    function r(a, b) { return Math.random() * (b - a) + a; }

    function tween(i, to, dec, ms) {
      var m = metrics[i], b = m.querySelector('b'), from = cur[i], t0 = null;
      var min = +m.dataset.min, max = +m.dataset.max;
      var bar = m.parentElement.querySelector('.bar i');
      if (bar) bar.style.width = Math.max(8, Math.min(100, Math.round((to - min) / (max - min) * 60 + 40))) + '%';
      m.classList.toggle('up', to > from); m.classList.toggle('down', to < from);
      function step(ts) {
        if (!t0) t0 = ts;
        var k = Math.min(1, (ts - t0) / ms), e = 1 - Math.pow(1 - k, 3);
        b.textContent = (from + (to - from) * e).toFixed(dec);
        if (k < 1) requestAnimationFrame(step); else { cur[i] = to; setTimeout(function () { m.classList.remove('up', 'down'); }, 900); }
      }
      if (reduce) { b.textContent = to.toFixed(dec); cur[i] = to; } else requestAnimationFrame(step);
    }

    function nextShot() {
      var p;
      do { p = squad[Math.floor(Math.random() * squad.length)]; } while (squad.indexOf(p) === last);
      last = squad.indexOf(p);
      var kind = kinds[Math.floor(Math.random() * kinds.length)];
      heroShot.classList.add('out');
      el('hero-res').className = 'hero-res';
      el('hero-tip').classList.remove('show');
      setTimeout(function () {
        el('hero-num').textContent = p.n;
        el('hero-name').textContent = p.name;
        el('hero-what').textContent = kind;
        el('hero-count').textContent = 'Tiro ' + shotNo + ' de la sesión';
        heroShot.classList.remove('out');
        var vals = { bal: r(p.bal[0], p.bal[1]), ang: r(p.ang[0], p.ang[1]), jump: r(p.jump[0], p.jump[1]), sweat: r(p.sweat[0], p.sweat[1]), lat: r(4.2, 8.6) };
        keys.forEach(function (k, i) {
          if (metrics[i]) tween(i, +vals[k].toFixed(+metrics[i].dataset.dec || 0), +metrics[i].dataset.dec || 0, 1400);
        });
        var good = (vals.bal - 85) / 12 + (vals.ang - 80) / 14;
        var made = Math.random() < p.skill * 0.6 + good * 0.25;
        setTimeout(function () {
          el('hero-res').textContent = made ? 'Encesta' : 'Falla';
          el('hero-res').className = 'hero-res show ' + (made ? 'ok' : 'ko');
          var tip;
          if (vals.sweat > 33) tip = 'Aviso al jugador: manos húmedas, pasa por la toalla antes del siguiente tiro.';
          else if (vals.bal < 88) tip = 'Aviso al jugador: carga más peso en una pierna, reparte el apoyo.';
          else if (vals.ang < 86) tip = 'Aviso al jugador: el codo se abre al soltar, ciérralo un poco.';
          else if (made) tip = 'Aviso al jugador: buen gesto, repítelo igual.';
          else tip = 'Aviso al jugador: la técnica es correcta, el fallo ha sido de puntería.';
          el('hero-tip').textContent = tip;
          el('hero-tip').classList.add('show');
        }, 1900);
        shotNo++;
      }, 450);
    }
    nextShot();
    (function loop() { setTimeout(function () { nextShot(); loop(); }, r(6500, 9000)); })();
  }

  // Formulario: se envía a Formspree si data-endpoint tiene un formulario válido.
  // Si no, abre el programa de correo con la solicitud escrita (plan B).
  var form = document.getElementById('form-contacto');
  if (form) {
    var ok = form.querySelector('.form-ok');
    var hint = form.querySelector('.form-hint');
    var btn = form.querySelector('button[type="submit"]');
    var endpoint = form.dataset.endpoint || '';
    var live = /^https:\/\/formspree\.io\/f\/[A-Za-z0-9]+$/.test(endpoint);
    if (live && hint) hint.textContent = 'Te responderemos a la dirección de correo que nos indiques.';

    function say(text, isError) {
      ok.textContent = text;
      ok.classList.toggle('error', !!isError);
      ok.style.display = 'block';
    }

    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      if (!form.checkValidity()) { form.reportValidity(); return; }
      var d = new FormData(form);
      d.set('_subject', 'Solicitud de demostración · ' + d.get('entidad'));

      if (!live) {
        var body = 'Nombre: ' + d.get('nombre') + '\nEntidad: ' + d.get('entidad') +
          '\nEmail: ' + d.get('email') + '\nTipo: ' + d.get('tipo') + '\n\n' + d.get('mensaje');
        window.location.href = 'mailto:' + form.dataset.to + '?subject=' +
          encodeURIComponent(d.get('_subject')) + '&body=' + encodeURIComponent(body);
        say('Gracias. Se ha abierto tu correo con la solicitud lista para enviar.');
        return;
      }

      btn.disabled = true; btn.textContent = 'Enviando…';
      fetch(endpoint, { method: 'POST', body: d, headers: { Accept: 'application/json' } })
        .then(function (r) {
          if (r.ok) { form.reset(); say('Gracias. Hemos recibido tu solicitud y te escribiremos pronto.'); return; }
          if (r.status === 429) { say('Hemos recibido muchas solicitudes seguidas. Espera un momento y vuelve a intentarlo.', true); return; }
          return r.json().then(function (j) {
            var msg = j && j.errors ? j.errors.map(function (e) { return e.message; }).join(' ') : '';
            say('No se ha podido enviar. ' + (msg || 'Inténtalo de nuevo o escríbenos a ' + form.dataset.to + '.'), true);
          });
        })
        .catch(function () { say('No hay conexión. Inténtalo de nuevo o escríbenos a ' + form.dataset.to + '.', true); })
        .then(function () { btn.disabled = false; btn.textContent = 'Solicitar demostración'; });
    });
  }

  // Etiquetas de los dispositivos: al pulsar, explican por qué se mide
  document.querySelectorAll('.card').forEach(function (card) {
    var info = card.querySelector('.tag-info');
    var tags = card.querySelectorAll('.tag[data-info]');
    tags.forEach(function (t) {
      t.addEventListener('click', function () {
        var open = t.classList.contains('on');
        tags.forEach(function (x) { x.classList.remove('on'); x.setAttribute('aria-pressed', 'false'); });
        if (open) { info.classList.remove('show'); return; }
        t.classList.add('on'); t.setAttribute('aria-pressed', 'true');
        info.textContent = t.dataset.info;
        info.classList.add('show');
      });
    });
  });

  var y = document.getElementById('year');
  if (y) y.textContent = new Date().getFullYear();
})();
