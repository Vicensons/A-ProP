// A ProP · Comparador de herramientas y perfiles de usuario
(function () {
  function $(id) { return document.getElementById(id); }

  // ---------- Comparador ----------
  var criteria = ['Cuánto se mueve el jugador', 'Cómo apoya y salta', 'Cómo mueve el brazo al tirar', 'Agarre del balón', 'Funciona en la pista real', 'Datos al instante', 'Sin cámaras ni grabaciones'];
  var tools = {
    video: { t: 'Vídeo', d: 'Muy útil para ver la jugada, pero alguien tiene que revisarlo a mano y no mide fuerzas, apoyos ni ángulos con precisión.', v: [1, 0, 1, 0, 1, 0, 0] },
    gps: { t: 'GPS y posicionamiento', d: 'Cuenta distancias, velocidades y aceleraciones. Dice cuánto se ha movido el jugador, pero no cómo lo ha hecho.', v: [2, 0, 0, 0, 2, 2, 2] },
    fuerza: { t: 'Plataforma de fuerza', d: 'Mide el salto con mucha precisión, pero solo en el laboratorio o en el gimnasio. El jugador tiene que ir a ella.', v: [0, 2, 0, 0, 0, 1, 2] },
    aprop: { t: 'A ProP', d: 'Mide la técnica del gesto en la propia pista y durante el entrenamiento real: apoyo, brazo y agarre a la vez, con el dato en menos de 10 ms.', v: [1, 2, 2, 2, 2, 2, 2] }
  };
  var marks = ['No lo mide', 'En parte', 'Sí'];

  function showTool(key) {
    var tool = tools[key];
    document.querySelectorAll('#compare [data-tool]').forEach(function (b) {
      var on = b.dataset.tool === key;
      b.classList.toggle('on', on); b.setAttribute('aria-selected', on);
    });
    $('compare-title').textContent = tool.t;
    $('compare-desc').textContent = tool.d;
    $('compare-list').innerHTML = criteria.map(function (c, i) {
      var v = tool.v[i];
      return '<li class="lv' + v + '" style="transition-delay:' + i * 60 + 'ms"><span>' + c + '</span><b>' + marks[v] + '</b></li>';
    }).join('');
  }
  if ($('compare')) {
    document.querySelectorAll('#compare [data-tool]').forEach(function (b) {
      b.addEventListener('click', function () { showTool(b.dataset.tool); });
    });
    showTool('aprop');
  }

  // ---------- Perfiles ----------
  var roles = {
    entrenador: { t: 'Para el entrenador', d: 'Entender por qué falla un tiro sin tener que adivinarlo, y corregirlo en el momento.', l: ['Ve cada tiro con su apoyo, brazo y agarre.', 'Recibe avisos claros durante el entrenamiento.', 'Compara jugadores y sesiones con datos objetivos.'], dev: ['Parche biomecánico', 'Plantillas'], view: 'Sesión en directo y mapa de tiro.' },
    fisico: { t: 'Para el preparador físico', d: 'Saber cuándo un jugador empieza a cansarse antes de que se note en el juego.', l: ['Controla la fuerza del salto a lo largo de la sesión.', 'Detecta diferencias entre las dos piernas.', 'Ajusta la carga de cada jugador según sus datos.'], dev: ['Plantillas'], view: 'Jugadores e informes por sesión.' },
    fisio: { t: 'Para el fisioterapeuta', d: 'Acompañar la vuelta a la pista de un jugador lesionado con datos, no solo con sensaciones.', l: ['Comprueba si protege la pierna lesionada.', 'Sigue la evolución semana a semana.', 'Comparte los datos con el cuerpo técnico.'], dev: ['Plantillas', 'Toalla de análisis'], view: 'Informes y evolución del jugador.' },
    jugador: { t: 'Para el jugador', d: 'Entender su propio gesto y ver que mejora con el trabajo de cada día.', l: ['Ve sus tiros y sus zonas fuertes en el mapa.', 'Recibe consejos sencillos y concretos.', 'Sigue su progreso de una sesión a otra.'], dev: ['Plantillas', 'Parche biomecánico'], view: 'Mapa de tiro e informes.' },
    club: { t: 'Para la dirección del club', d: 'Tomar decisiones con datos y cuidar la inversión que supone cada jugador.', l: ['Informes claros de la evolución de la plantilla.', 'Datos guardados en el propio club, con el RGPD.', 'Soporte de cercanía en la Comunitat Valenciana.'], dev: ['Todo el ecosistema'], view: 'Informes y estado de los dispositivos.' }
  };
  function showRole(key) {
    var r = roles[key];
    document.querySelectorAll('#roles [data-role]').forEach(function (b) {
      var on = b.dataset.role === key;
      b.classList.toggle('on', on); b.setAttribute('aria-selected', on);
    });
    var panel = document.querySelector('.role-panel');
    panel.classList.add('swap');
    setTimeout(function () {
      $('role-title').textContent = r.t;
      $('role-desc').textContent = r.d;
      $('role-list').innerHTML = r.l.map(function (x) { return '<li>' + x + '</li>'; }).join('');
      $('role-devs').innerHTML = r.dev.map(function (x) { return '<span class="chip">' + x + '</span>'; }).join('');
      $('role-view').textContent = r.view;
      panel.classList.remove('swap');
    }, 180);
  }
  if ($('roles')) {
    document.querySelectorAll('#roles [data-role]').forEach(function (b) {
      b.addEventListener('click', function () { showRole(b.dataset.role); });
    });
    showRole('entrenador');
  }

  // ---------- Preguntas: solo una abierta a la vez ----------
  var faqs = document.querySelectorAll('.faq details');
  faqs.forEach(function (d) {
    d.addEventListener('toggle', function () {
      if (d.open) faqs.forEach(function (o) { if (o !== d) o.open = false; });
    });
  });
})();
