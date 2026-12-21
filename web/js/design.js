// A ProP · Portada animada, carrusel de mensajes y menús desplegables
(function () {
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var header = document.querySelector('.header');
  var hero = document.getElementById('inicio');

  // ---------- Cabecera: transparente sobre la portada ----------
  function headerState() {
    var overHero = window.scrollY < hero.offsetHeight - 80;
    var menuOpen = header.matches(':hover') && header.querySelector('.nav-item:hover');
    var open = document.querySelector('.nav.open');
    header.classList.toggle('over', overHero && !menuOpen && !open);
    header.classList.toggle('solid', !overHero);
  }
  window.addEventListener('scroll', headerState, { passive: true });
  header.addEventListener('mouseover', headerState);
  header.addEventListener('mouseleave', function () { header.classList.remove('nomega'); setTimeout(headerState, 30); });
  header.addEventListener('focusin', function () { header.classList.remove('over'); });
  header.addEventListener('click', function () { setTimeout(headerState, 30); });
  headerState();

  // ---------- Enlaces del menú que abren algo concreto ----------
  function closeMenus() {
    document.activeElement && document.activeElement.blur();
    header.classList.add('nomega');
  }
  document.querySelectorAll('[data-goview]').forEach(function (a) {
    a.addEventListener('click', function () {
      var b = document.querySelector('.app-nav[data-view="' + a.dataset.goview + '"]');
      if (b) b.click();
    });
  });
  document.querySelectorAll('[data-gorole]').forEach(function (a) {
    a.addEventListener('click', function () {
      var b = document.querySelector('#roles [data-role="' + a.dataset.gorole + '"]');
      if (b) b.click();
    });
  });
  document.querySelectorAll('[data-goroute]').forEach(function (a) {
    a.addEventListener('click', function () { if (window.aPropRoute) setTimeout(window.aPropRoute, 500); });
  });
  document.querySelectorAll('.mega a').forEach(function (a) { a.addEventListener('click', closeMenus); });

  // ---------- Carrusel de mensajes ----------
  var slides = hero.querySelectorAll('.slide');
  var dots = hero.querySelectorAll('.slide-dots button');
  var dotsBox = hero.querySelector('.slide-dots');
  var nextT = document.getElementById('slide-next-t');
  var SLIDE_MS = 8000, cur = 0, timer = null;
  dotsBox.style.setProperty('--slide-ms', SLIDE_MS + 'ms');
  function title(i) { return slides[i].querySelector('h1').textContent.replace(/\.$/, ''); }
  function goSlide(i) {
    cur = (i + slides.length) % slides.length;
    slides.forEach(function (s, j) { s.classList.toggle('on', j === cur); });
    dots.forEach(function (d, j) {
      d.classList.remove('on'); void d.offsetWidth;
      d.classList.toggle('on', j === cur);
    });
    nextT.textContent = title((cur + 1) % slides.length);
    schedule();
  }
  function schedule() {
    clearTimeout(timer);
    if (!reduce) timer = setTimeout(function () { goSlide(cur + 1); }, SLIDE_MS);
  }
  dots.forEach(function (d, j) { d.addEventListener('click', function () { goSlide(j); }); });
  document.getElementById('slide-next').addEventListener('click', function () { goSlide(cur + 1); });
  var slidesBox = document.getElementById('hero-slides');
  slidesBox.addEventListener('mouseenter', function () { clearTimeout(timer); dotsBox.classList.add('paused'); });
  slidesBox.addEventListener('mouseleave', function () { dotsBox.classList.remove('paused'); goSlide(cur); });
  goSlide(0);

  // ---------- Fondo animado: media pista vista desde arriba ----------
  var cv = document.getElementById('hero-bg');
  var ctx = cv.getContext('2d');
  var W, H, S, ox, oy, dpr;
  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = cv.clientWidth; H = cv.clientHeight;
    cv.width = W * dpr; cv.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // la pista ocupa la parte derecha
    S = Math.min(W * 0.95 / 15, H * 0.92 / 14);  // px por metro
    ox = W * 0.56 - 7.5 * S; oy = H * 0.54 - 7 * S;
  }
  function P(x, y) { return [ox + x * S, oy + y * S]; } // metros -> px (canasta arriba)
  var hoop = [7.5, 1.575];

  // jugadores que se mueven por la pista
  var nums = ['07', '11', '04', '15', '21'];
  var players = nums.map(function (n, i) {
    return { n: n, x: 2 + i * 2.8, y: 5 + (i % 2) * 3, tx: 0, ty: 0, trail: [], t: 0 };
  });
  function newTarget(p) {
    var a = Math.random() * Math.PI, r = 2.5 + Math.random() * 5.5;
    p.tx = Math.max(0.8, Math.min(14.2, hoop[0] + Math.cos(a) * r));
    p.ty = Math.max(1.2, Math.min(12.5, hoop[1] + Math.sin(a) * r));
  }
  players.forEach(newTarget);

  var shots = [], pulses = [], packets = [];
  var lastShot = 0;

  function drawCourt() {
    ctx.save();
    ctx.strokeStyle = 'rgba(0,194,255,.26)'; ctx.lineWidth = 1.5;
    var a = P(0, 0), b = P(15, 14);
    ctx.strokeRect(a[0], a[1], b[0] - a[0], b[1] - a[1]);
    // zona
    var z1 = P(5.05, 0), z2 = P(9.95, 5.8);
    ctx.strokeRect(z1[0], z1[1], z2[0] - z1[0], z2[1] - z1[1]);
    // círculo de tiro libre
    var c = P(7.5, 5.8);
    ctx.beginPath(); ctx.arc(c[0], c[1], 1.8 * S, 0, Math.PI); ctx.stroke();
    // línea de triple
    var h = P(hoop[0], hoop[1]);
    ctx.beginPath();
    var l1 = P(0.9, 0), l2 = P(0.9, 2.99), r1 = P(14.1, 0), r2 = P(14.1, 2.99);
    ctx.moveTo(l1[0], l1[1]); ctx.lineTo(l2[0], l2[1]);
    var ang = Math.atan2(Math.sqrt(6.75 * 6.75 - 6.6 * 6.6), 6.6);
    ctx.arc(h[0], h[1], 6.75 * S, Math.PI - ang, ang, true);
    ctx.lineTo(r1[0], r1[1]);
    ctx.stroke();
    // medio campo
    var m = P(7.5, 14);
    ctx.beginPath(); ctx.arc(m[0], m[1], 1.8 * S, Math.PI, 0); ctx.stroke();
    // aro y tablero
    ctx.strokeStyle = 'rgba(0,194,255,.55)'; ctx.lineWidth = 2;
    var t1 = P(6.6, 1.2), t2 = P(8.4, 1.2);
    ctx.beginPath(); ctx.moveTo(t1[0], t1[1]); ctx.lineTo(t2[0], t2[1]); ctx.stroke();
    ctx.beginPath(); ctx.arc(h[0], h[1], 0.3 * S, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
  }

  function shoot(now) {
    var p = players[Math.floor(Math.random() * players.length)];
    var made = Math.random() < 0.55;
    shots.push({ p: p, x0: p.x, y0: p.y, t0: now, dur: 1100, made: made, off: made ? 0 : (Math.random() < .5 ? -0.55 : 0.55) });
  }

  function frame(now) {
    if (!visible) { raf = null; return; }
    ctx.clearRect(0, 0, W, H);
    drawCourt();

    // jugadores
    players.forEach(function (p) {
      var dx = p.tx - p.x, dy = p.ty - p.y, d = Math.hypot(dx, dy);
      if (d < 0.1) newTarget(p);
      else { p.x += dx / d * 0.018; p.y += dy / d * 0.018; }
      p.trail.push([p.x, p.y]); if (p.trail.length > 70) p.trail.shift();
      ctx.beginPath();
      p.trail.forEach(function (q, i) { var s = P(q[0], q[1]); if (i) ctx.lineTo(s[0], s[1]); else ctx.moveTo(s[0], s[1]); });
      ctx.strokeStyle = 'rgba(0,194,255,.22)'; ctx.lineWidth = 2; ctx.stroke();
      var s = P(p.x, p.y);
      var g = ctx.createRadialGradient(s[0], s[1], 0, s[0], s[1], 22);
      g.addColorStop(0, 'rgba(0,194,255,.35)'); g.addColorStop(1, 'rgba(0,194,255,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(s[0], s[1], 22, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#00C2FF'; ctx.beginPath(); ctx.arc(s[0], s[1], 5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.75)'; ctx.font = 'bold 12px Arial';
      ctx.fillText('#' + p.n, s[0] + 9, s[1] - 9);
      // paquetes de datos que salen del jugador
      if (Math.random() < 0.012) packets.push({ x: s[0], y: s[1], a: 1 });
    });

    // paquetes de datos que suben y se desvanecen
    packets = packets.filter(function (k) {
      k.y -= 0.6; k.a -= 0.012;
      ctx.fillStyle = 'rgba(0,194,255,' + Math.max(0, k.a) * 0.8 + ')';
      ctx.fillRect(k.x - 2, k.y, 4, 4);
      return k.a > 0;
    });

    // tiros: parábola hacia el aro
    if (now - lastShot > 2600 + Math.random() * 1500) { shoot(now); lastShot = now; }
    var h = P(hoop[0], hoop[1]);
    shots = shots.filter(function (sh) {
      var k = Math.min(1, (now - sh.t0) / sh.dur);
      var a = P(sh.x0, sh.y0);
      var ex = h[0] + sh.off * S, ey = h[1];
      var mx = (a[0] + ex) / 2, my = (a[1] + ey) / 2 - Math.hypot(ex - a[0], ey - a[1]) * 0.45;
      ctx.setLineDash([4, 6]); ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(a[0], a[1]);
      var steps = Math.round(k * 30);
      for (var i = 1; i <= steps; i++) {
        var t = i / 30, x = (1 - t) * (1 - t) * a[0] + 2 * (1 - t) * t * mx + t * t * ex, y = (1 - t) * (1 - t) * a[1] + 2 * (1 - t) * t * my + t * t * ey;
        ctx.lineTo(x, y);
      }
      ctx.stroke(); ctx.setLineDash([]);
      var bx = (1 - k) * (1 - k) * a[0] + 2 * (1 - k) * k * mx + k * k * ex, by = (1 - k) * (1 - k) * a[1] + 2 * (1 - k) * k * my + k * k * ey;
      ctx.fillStyle = '#FFFFFF'; ctx.beginPath(); ctx.arc(bx, by, 4.5, 0, Math.PI * 2); ctx.fill();
      if (k >= 1 && !sh.done) { sh.done = true; pulses.push({ x: ex, y: ey, r: 4, made: sh.made }); }
      return k < 1 || now - sh.t0 < sh.dur + 600;
    });

    // ondas al llegar al aro
    pulses = pulses.filter(function (p) {
      p.r += 1.4;
      var al = Math.max(0, 1 - p.r / 70);
      ctx.strokeStyle = p.made ? 'rgba(0,194,255,' + al + ')' : 'rgba(255,255,255,' + al * 0.6 + ')';
      ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.stroke();
      return al > 0;
    });

    raf = requestAnimationFrame(frame);
  }

  var raf = null, visible = true;
  resize();
  window.addEventListener('resize', resize);
  if (reduce) { drawCourt(); return; }
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(function (e) {
      visible = e[0].isIntersecting && !document.hidden;
      if (visible && !raf) raf = requestAnimationFrame(frame);
    }).observe(hero);
  }
  document.addEventListener('visibilitychange', function () {
    visible = !document.hidden;
    if (visible && !raf) raf = requestAnimationFrame(frame);
  });
  raf = requestAnimationFrame(frame);
})();
