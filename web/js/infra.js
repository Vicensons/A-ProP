// A ProP · Esquema interactivo de la infraestructura
(function () {
  var box = document.getElementById('infra');
  if (!box) return;
  var detail = document.getElementById('infra-detail');
  var nodes = box.querySelectorAll('.node');

  var info = {
    sensores: { k: 'En la pista', t: 'Sensores del jugador', what: 'Las plantillas, el parche y la toalla envían cada medida por una red inalámbrica privada del pabellón.', tech: 'Wi-Fi privado · MQTT cifrado', why: 'Usan una red solo para ellos, separada de la del público y de la del club.' },
    entrenador: { k: 'En la pista', t: 'Entrenador', what: 'Abre el panel desde una tableta o un portátil y ve los datos mientras el jugador entrena.', tech: 'Navegador web · HTTPS', why: 'No necesita instalar nada: basta con el navegador y su usuario.' },
    admin: { k: 'Desde fuera', t: 'Administrador remoto', what: 'El equipo técnico de A ProP mantiene el sistema sin desplazarse al pabellón.', tech: 'VPN WireGuard · claves SSH', why: 'Solo se puede entrar por un túnel cifrado y con clave, nunca con contraseña.' },
    firewall: { k: 'Puerta de entrada', t: 'Cortafuegos y VPN', what: 'Decide qué tráfico puede pasar entre Internet, los sensores y cada zona interna.', tech: 'OPNsense en una máquina virtual (KVM)', why: 'Todo está cerrado por defecto. Solo se abren los pasos imprescindibles, y así un problema en una zona no llega a las demás.' },
    nginx: { k: 'Zona pública controlada', t: 'Nginx', what: 'Es la puerta web: recibe las conexiones del entrenador, las cifra con HTTPS y las reparte al servicio correcto.', tech: 'Proxy inverso · certificados TLS', why: 'Ningún servicio interno queda expuesto directamente. Nginx hace de intermediario.' },
    mqtt: { k: 'Zona pública controlada', t: 'Mosquitto (MQTT)', what: 'Recibe miles de mensajes por segundo de los sensores y los entrega a quien los necesita.', tech: 'Broker MQTT con cifrado (MQTTS)', why: 'MQTT es muy ligero, pensado para dispositivos pequeños con poca batería y para respuestas en milisegundos.' },
    grafana: { k: 'Zona pública controlada', t: 'Grafana', what: 'Convierte los datos en gráficas y paneles que el entrenador entiende de un vistazo.', tech: 'Paneles web en tiempo real', why: 'Permite crear vistas distintas para entrenador, fisioterapeuta o jugador sin programar.' },
    docker: { k: 'Servicios internos', t: 'Aplicaciones en Docker', what: 'Los programas que analizan cada tiro y calculan los indicadores funcionan en contenedores.', tech: 'Docker sobre Debian 12', why: 'Cada aplicación va empaquetada con todo lo que necesita, así se instala igual en cualquier pabellón.' },
    db: { k: 'Base de datos', t: 'PostgreSQL + TimescaleDB', what: 'Guarda cada medida con su hora exacta para poder comparar sesiones, jugadores y temporadas.', tech: 'PostgreSQL 16 con la extensión TimescaleDB', why: 'TimescaleDB está pensada para datos que llegan sin parar en el tiempo. Está aislada: solo hablan con ella los servicios autorizados.' },
    ansible: { k: 'Gestión', t: 'Ansible y Bash', what: 'Instala y configura todo el sistema con un solo comando, siempre de la misma forma.', tech: 'Infraestructura como código · Git', why: 'Un pabellón nuevo queda listo en menos de 10 minutos y sin errores manuales.' },
    monitor: { k: 'Gestión', t: 'Prometheus', what: 'Vigila la salud del servidor: memoria, disco, temperatura y consumo eléctrico.', tech: 'Prometheus + Node Exporter', why: 'Avisa antes de que algo falle, por ejemplo si el disco se llena o sube la temperatura.' },
    backup: { k: 'Gestión', t: 'Proxmox Backup Server', what: 'Hace copias de seguridad automáticas de todos los servicios y de la base de datos.', tech: 'Copias cifradas, incrementales e inmutables', why: 'Sigue la regla 3-2-1 y permite recuperar un servicio en menos de 15 minutos.' },
    proxmox: { k: 'La base de todo', t: 'Proxmox VE', what: 'Un único micro-servidor sin ventilador ejecuta todas las piezas como máquinas virtuales y contenedores.', tech: 'Proxmox VE · Debian 12 · LXC y KVM', why: 'Gasta unos 15 W, cabe en un armario del pabellón y aísla cada servicio de los demás (Green IT).' }
  };

  var route = [
    ['sensores', 'El jugador lanza', 'La plantilla y el parche registran el apoyo y el ángulo del codo en ese instante.'],
    ['firewall', 'Pasa el control', 'El cortafuegos comprueba que el mensaje viene de la red de sensores y le deja pasar.'],
    ['mqtt', 'Llega al broker', 'Mosquitto recibe el dato cifrado en pocos milisegundos.'],
    ['docker', 'Se analiza', 'La aplicación de análisis relaciona apoyo, brazo y agarre con el resultado del tiro.'],
    ['db', 'Se guarda', 'La medida queda almacenada con su hora exacta para compararla más adelante.'],
    ['grafana', 'Se dibuja', 'Grafana actualiza las gráficas con el nuevo tiro.'],
    ['nginx', 'Sale cifrado', 'Nginx entrega el panel por HTTPS a la tableta del entrenador.'],
    ['entrenador', 'El entrenador lo ve', 'Todo el recorrido dura menos de 10 milisegundos y sin salir del pabellón.']
  ];

  var timer = null;

  function clear() {
    nodes.forEach(function (n) { n.classList.remove('on', 'flow'); });
  }
  function stop() { if (timer) { clearTimeout(timer); timer = null; } }

  function show(key) {
    stop(); clear();
    var d = info[key];
    box.querySelector('[data-node="' + key + '"]').classList.add('on');
    detail.innerHTML = '<p class="infra-kicker">' + d.k + '</p><h3>' + d.t + '</h3><p>' + d.what + '</p>' +
      '<dl><dt>Tecnología</dt><dd>' + d.tech + '</dd></dl><p class="why">' + d.why + '</p>' +
      '<button class="btn btn-primary" id="infra-play">Ver el recorrido del dato</button>';
    bindPlay();
    // En móvil y tableta la explicación queda debajo del esquema: se lleva a la vista
    if (window.innerWidth <= 980) detail.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  // ---------- recorrido del dato: automático o manual ----------
  var STEP_MS = 5000;
  var mode = 'auto';
  var idx = 0;

  function play(i, m) {
    stop(); clear();
    if (m) mode = m;
    idx = Math.max(0, Math.min(route.length - 1, i || 0));
    var step = route[idx];
    var last = idx === route.length - 1;
    box.querySelector('[data-node="' + step[0] + '"]').classList.add('flow');
    var bars = route.map(function (_, j) { return '<i class="' + (j <= idx ? 'on' : '') + '"></i>'; }).join('');
    var controls;
    if (mode === 'auto') {
      controls = last
        ? '<button class="btn btn-primary" data-act="restart">Verlo otra vez</button>'
        : '<div class="infra-timer"><span style="animation-duration:' + STEP_MS + 'ms"></span></div>' +
          '<button class="btn btn-primary" data-act="pause">Pausar y seguir a mano</button>';
    } else {
      controls = '<div class="infra-ctrl">' +
        '<button class="btn btn-ghost-dark" data-act="prev"' + (idx === 0 ? ' disabled' : '') + '>← Anterior</button>' +
        (last ? '<button class="btn btn-primary" data-act="restart">Empezar</button>'
              : '<button class="btn btn-primary" data-act="next">Siguiente →</button>') +
        '</div>';
    }
    detail.innerHTML =
      '<div class="infra-mode" role="group" aria-label="Modo del recorrido">' +
        '<button data-act="auto" class="' + (mode === 'auto' ? 'on' : '') + '">Automático</button>' +
        '<button data-act="manual" class="' + (mode === 'manual' ? 'on' : '') + '">Manual</button>' +
      '</div>' +
      '<p class="infra-kicker">Recorrido del dato · paso ' + (idx + 1) + ' de ' + route.length + '</p>' +
      '<div class="infra-steps">' + bars + '</div><h3>' + step[1] + '</h3><p>' + step[2] + '</p>' + controls;

    detail.querySelectorAll('[data-act]').forEach(function (b) {
      b.addEventListener('click', function () {
        var a = b.dataset.act;
        if (a === 'auto') play(idx, 'auto');
        else if (a === 'manual' || a === 'pause') play(idx, 'manual');
        else if (a === 'prev') play(idx - 1);
        else if (a === 'next') play(idx + 1);
        else if (a === 'restart') play(0);
      });
    });
    if (mode === 'auto' && !last) timer = setTimeout(function () { play(idx + 1); }, STEP_MS);
  }

  window.aPropRoute = function () { play(0, 'auto'); };

  function bindPlay() {
    var b = document.getElementById('infra-play');
    if (b) b.addEventListener('click', function () { play(0, 'auto'); });
  }

  // Flechas del teclado en modo manual
  document.addEventListener('keydown', function (e) {
    if (mode !== 'manual' || !detail.querySelector('.infra-ctrl')) return;
    var r = box.getBoundingClientRect();
    if (r.bottom < 0 || r.top > innerHeight) return;
    if (e.key === 'ArrowRight' && idx < route.length - 1) play(idx + 1);
    if (e.key === 'ArrowLeft' && idx > 0) play(idx - 1);
  });

  nodes.forEach(function (n) {
    n.addEventListener('click', function () { show(n.dataset.node); });
  });
  bindPlay();
})();
