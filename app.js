/* Laboratorio · Hospital Distrital de Laredo — consulta de resultados (solo lectura).
   Los datos de pacientes viven solo en la memoria de la página: no se guardan
   en el equipo. La sesión se borra al cerrar la pestaña, salvo que la persona
   marque «Mantener mi sesión en este equipo»: entonces dura hasta que toque Salir. */
(function () {
  'use strict';
  if (window.top !== window.self) return;      // nadie puede mostrarla dentro de otra página
  var C = window.CONFIG, $ = function (id) { return document.getElementById(id); };
  var vista = $('vista'), LLAVE = 'lab.sesion', TOQUE = 'lab.toque', INACTIVIDAD = 15 * 60000;
  var sesion = leer(sessionStorage) || leer(localStorage);
  var yo = null, ultima = { q: '', r: null }, reloj = 0, turno = 0;
  var toque = Number(sessionStorage.getItem(TOQUE)) || Date.now(), abierta = Date.now();

  /* ---------- utilidades ---------- */
  function h(etiqueta, props) {
    var e = document.createElement(etiqueta), hijos = [].slice.call(arguments, 2);
    Object.keys(props || {}).forEach(function (k) {
      if (props[k] == null || props[k] === false) return;
      if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), props[k]);
      else if (k === 'clase') e.className = props[k];
      else e.setAttribute(k, props[k] === true ? '' : props[k]);
    });
    hijos.flat(3).forEach(function (x) { if (x != null && x !== false && x !== '') e.append(x); });
    return e;
  }
  function mostrar() {
    vista.replaceChildren.apply(vista, [].slice.call(arguments).flat(3).filter(Boolean));
    document.body.classList.toggle('en-portada', !!vista.querySelector('.portada'));
    window.scrollTo(0, 0);
  }
  function anunciar(t) { $('anuncio').textContent = t; }
  function cargando(t) { return h('p', { clase: 'cargando' }, t); }
  function fecha(iso) { return iso ? iso.split('-').reverse().join('/') : 'Sin fecha'; }
  function hora(iso) { return new Date(iso).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit', hour12: false }); }
  function plural(n, uno, varios) { return miles(n) + ' ' + (n === 1 ? uno : varios); }
  function miles(n) { return String(n).replace(/\B(?=(\d{3})+$)/g, ' '); }
  function dia(iso) { var d = new Date(iso + 'T12:00').toLocaleDateString('es-PE', { weekday: 'long' }); return d.charAt(0).toUpperCase() + d.slice(1) + ' ' + fecha(iso); }
  function mes(m) {
    return /^\d{4}-\d\d$/.test(m) ? new Date(m + '-15T12:00').toLocaleDateString('es-PE', { month: 'long', year: 'numeric' }) : m;
  }

  /* ---------- sesión ---------- */
  function leer(donde) { return JSON.parse(donde.getItem(LLAVE) || 'null'); }
  /** m: mantener en este equipo. Al renovar la sesión se conserva lo elegido. */
  function guardar(s, m) {
    if (m === undefined) m = !!(sesion && sesion.m);
    sesion = s && { a: s.access_token, r: s.refresh_token, v: Date.now() + (s.expires_in || 3600) * 1000, m: m };
    sessionStorage.removeItem(LLAVE); localStorage.removeItem(LLAVE);
    if (sesion) (m ? localStorage : sessionStorage).setItem(LLAVE, JSON.stringify(sesion)); else sessionStorage.removeItem(TOQUE);
  }
  function salir(motivo) {
    // scope=local: cerrar aquí no cierra la sesión de sus otros equipos.
    if (sesion) fetch(C.SB_URL + '/auth/v1/logout?scope=local', { method: 'POST', headers: cab(sesion.a) }).catch(function () {});
    olvidar(motivo);
  }
  function olvidar(motivo) {
    guardar(null); yo = null; ultima = { q: '', r: null }; turno++;
    entrar(motivo);
  }
  // Si sale en otra ventana del mismo equipo, esta también vuelve al ingreso.
  window.addEventListener('storage', function (ev) { if (ev.key === LLAVE && !ev.newValue && sesion && sesion.m) { sesion = null; olvidar(); } });
  function cab(jwt) {
    var c = { apikey: C.SB_KEY, 'Content-Type': 'application/json' };
    if (jwt) c.Authorization = 'Bearer ' + jwt;
    return c;
  }
  async function red(url, opciones) {
    try { return await fetch(url, opciones); }
    catch (x) { var e = new Error('No hay conexión. Revise su internet e intente de nuevo.'); e.tipo = 'red'; throw e; }
  }
  async function auth(ruta, cuerpo) {
    var r = await red(C.SB_URL + '/auth/v1/' + ruta, { method: 'POST', headers: cab(), body: JSON.stringify(cuerpo) });
    var d = await r.json().catch(function () { return {}; });
    // Si el servicio falla al renovar, la sesión guardada no se pierde.
    if (ruta.indexOf('refresh_token') > 0 && (r.status === 429 || r.status >= 500)) {
      var f = new Error('El servicio no responde. Intente de nuevo en unos minutos.'); f.tipo = 'red'; throw f;
    }
    if (!r.ok) {
      var cod = d.error_code || '';
      throw new Error(cod === 'email_not_confirmed' ? 'Falta confirmar su correo. Abra el enlace que le enviamos.'
        : cod === 'weak_password' ? 'Elija una contraseña más larga.'
        : cod === 'user_already_exists' ? 'Ya hay una cuenta con ese correo. Ingrese con su contraseña.'
        : r.status === 429 ? 'Demasiados intentos. Espere unos minutos.'
        : ruta === 'signup' ? 'No se pudo crear la cuenta. Revise el correo e intente de nuevo.'
        : 'El correo o la contraseña no coinciden.');
    }
    return d;
  }
  async function jwt() {
    // Otra ventana pudo haberla renovado o cerrado: vale lo que está guardado.
    if (sesion && sesion.m) sesion = leer(localStorage);
    if (!sesion) throw vencida();
    if (sesion.v - Date.now() < 60000) {
      try { guardar(await auth('token?grant_type=refresh_token', { refresh_token: sesion.r })); } catch (e) { throw e.tipo === 'red' ? e : vencida(); }
    }
    return sesion.a;
  }
  function vencida() { var e = new Error('Su sesión venció. Vuelva a ingresar.'); e.tipo = 'sesion'; return e; }

  async function base(metodo, ruta, cuerpo) {
    var c = cab(await jwt()); c.Prefer = 'return=representation';
    if (metodo === 'POST') c.Prefer = 'return=minimal';
    var r = await red(C.SB_URL + '/rest/v1/' + ruta, { method: metodo, headers: c, body: cuerpo && JSON.stringify(cuerpo) });
    if (r.status === 401) throw vencida();
    if (!r.ok) throw new Error('No se pudo completar la acción. Intente de nuevo.');
    return r.status === 201 || r.status === 204 ? null : r.json();
  }
  /** El Apps Script no responde la consulta previa de CORS: por eso text/plain. */
  async function pedir(datos) {
    datos.jwt = await jwt();
    var r;
    try {
      r = await fetch(C.API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(datos) });
      r = await r.json();
    } catch (e) { throw new Error('No hay conexión con el laboratorio. Revise su internet e intente de nuevo.'); }
    if (!r.ok) { var e = new Error(r.error); e.tipo = r.tipo; throw e; }
    return r;
  }
  function fallo(e) { if (e.tipo === 'sesion') salir(e.message); else if (e.tipo === 'acceso') arrancar(); else return e.message; }

  ['pointerdown', 'keydown'].forEach(function (t) { document.addEventListener(t, vigilar, { passive: true }); });
  /** Devuelve true si cerró la sesión. Compara la hora, además del reloj: en un celular
   *  el reloj se detiene mientras la aplicación está en segundo plano. */
  function vigilar() {
    clearTimeout(reloj);
    if (sesion && !sesion.m && Date.now() - toque >= INACTIVIDAD) { porInactividad(); return true; }
    toque = Date.now();
    if (sesion && !sesion.m) { sessionStorage.setItem(TOQUE, toque); reloj = setTimeout(porInactividad, INACTIVIDAD); }
  }
  function porInactividad() { if (sesion && !sesion.m) salir('La sesión se cerró por 15 minutos sin uso.'); }
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) return;
    if (sesion && !sesion.m) { if (Date.now() - toque >= INACTIVIDAD) porInactividad(); }
    // Instalada, puede quedar abierta días: al volver, toma la última versión. Con la
    // sesión mantenida, solo tras una hora sin tocarla, para no quitarle lo que mira.
    else if (Date.now() - (sesion ? toque : abierta) > 3600000 && ![].some.call(document.querySelectorAll('input:not([type=checkbox])'), function (i) { return i.value; })) return location.reload();
    contarSolicitudes();
  });

  /** El botón Atrás del celular vuelve a la búsqueda en vez de cerrar la aplicación. */
  function dentro() { if (!history.state) history.pushState({ dentro: true }, ''); }
  window.addEventListener('popstate', function () { if (sesion && yo && yo.activo) { turno++; buscador(); } });

  /* ---------- instalar en el equipo ---------- */
  var oferta = null, APPLE = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  function instalada() { return navigator.standalone === true || matchMedia('(display-mode: standalone)').matches; }
  window.addEventListener('beforeinstallprompt', function (ev) { ev.preventDefault(); oferta = ev; });
  async function instalar() {
    if (oferta) {
      var o = oferta; oferta = null; o.prompt();
      if ((await o.userChoice).outcome === 'accepted') entrar('Se está instalando. Después, ábrala desde su ícono: «Lab. Laredo».');
      return;
    }
    var este = APPLE ? 0 : /Android/.test(navigator.userAgent) ? 1 : 2;
    portada(h('div', { clase: 'acceso' }, h('h1', {}, 'Instale la aplicación'),
      h('p', { clase: 'nota' }, 'Queda con su ícono, como cualquier otra. No guarda datos de pacientes en el equipo.'),
      h('div', { clase: 'guia' }, [
        ['iPhone o iPad', ['Abra esta página en Safari.', 'Toque Compartir: el cuadrado con una flecha hacia arriba. Si no lo ve, está dentro del botón de los tres puntos.', 'Elija «Agregar a Inicio» y toque «Agregar».']],
        ['Android', ['Abra esta página en Chrome.', 'Toque los tres puntos de arriba a la derecha.', 'Elija «Agregar a la pantalla principal» y toque «Instalar».']],
        ['Computadora', ['Abra esta página en Chrome o Edge.', 'En la barra de la dirección, a la derecha, haga clic en el ícono de instalar.', 'Haga clic en «Instalar». En una Mac con Safari: menú Archivo, «Agregar al Dock».']]
      ].map(function (x, i) { return h('details', { open: i === este }, h('summary', {}, x[0]), h('ol', {}, x[1].map(function (y) { return h('li', {}, y); }))); })),
      h('button', { clase: 'boton claro', type: 'button', onclick: function () { entrar(); } }, 'Volver al ingreso')));
  }

  /* ---------- formularios ---------- */
  function formulario(campos, texto, accion, extra) {
    var err = h('p', { clase: 'error', role: 'alert' }), b = h('button', { clase: 'boton', type: 'submit' }, texto);
    var f = h('form', { clase: 'acceso', onsubmit: async function (ev) {
      ev.preventDefault(); err.textContent = ''; b.disabled = true; b.textContent = 'Un momento…';
      try { await accion(Object.fromEntries(new FormData(f))); }
      catch (e) { var m = fallo(e); if (m) err.textContent = m; }
      b.disabled = false; b.textContent = texto;
    } }, campos, err, b, extra);
    return f;
  }
  function campo(texto, props) {
    var id = 'c-' + props.name, i = h('input', Object.assign({ required: true, id: id }, props));
    return h('div', { clase: 'campo' }, h('label', { for: id }, texto), props.type !== 'password' ? i : h('div', { clase: 'clave' }, i,
      h('button', { type: 'button', 'aria-label': 'Mostrar la contraseña', onclick: function (ev) {
        var ver = i.type === 'password'; i.type = ver ? 'text' : 'password';
        ev.currentTarget.textContent = ver ? 'Ocultar' : 'Mostrar';
        ev.currentTarget.setAttribute('aria-label', (ver ? 'Ocultar' : 'Mostrar') + ' la contraseña'); i.focus();
      } }, 'Mostrar')));
  }

  function dibujo(id) { return $(id).content.cloneNode(true); }
  function nombreHospital() { return h('span', { clase: 'hospital' }, h('span', { clase: 'verde' }, 'Hospital Distrital '), h('span', { clase: 'azul' }, 'de Laredo')); }

  /** Portada: el edificio del hospital a un lado; el formulario al otro. */
  function portada() {
    var hojas = [].slice.call(arguments);
    mostrar(h('div', { clase: 'portada' },
      h('div', { clase: 'frente' }, dibujo('fachada'),
        h('p', { clase: 'titular' }, dibujo('emblema'), nombreHospital())),
      h('div', { clase: 'lado' }, hojas, h('p', { clase: 'nota resguardo' }, 'Uso exclusivo del personal autorizado. Cada consulta queda registrada con su nombre.'))));
  }
  function entrar(aviso) {
    menu();
    if (!C.API || !C.SB_URL || !C.SB_KEY) {
      return portada(h('div', { clase: 'acceso' }, h('h1', {}, 'Falta configurar'), h('p', {}, 'Complete app/config.js como indica LEEME.md.')));
    }
    portada(formulario([
      h('h1', {}, 'Resultados de laboratorio'),
      !aviso && h('p', { clase: 'nota' }, 'Ingrese con su correo y contraseña.'),
      aviso && h('p', { clase: 'avisos', role: 'status' }, aviso),
      campo('Correo', { name: 'email', type: 'email', autocomplete: 'username' }),
      campo('Contraseña', { name: 'password', type: 'password', autocomplete: 'current-password' }),
      h('label', { clase: 'mantener' }, h('input', { type: 'checkbox', name: 'mantener' }),
        h('span', {}, 'Mantener mi sesión en este equipo', h('small', {}, 'Márquelo solo si el equipo es suyo y tiene bloqueo de pantalla.')))
    ], 'Ingresar', async function (d) {
      var m = !!d.mantener; delete d.mantener;
      guardar(await auth('token?grant_type=password', d), m); await arrancar();
    },
    [C.DEMO && h('button', { clase: 'boton claro', type: 'button', onclick: async function (ev) { var m = ev.currentTarget.form.elements.mantener.checked; guardar(await auth('token?grant_type=password', { demo: true }), m); arrancar(); } }, 'Entrar a la demostración'),
      h('p', { clase: 'cambio' }, '¿Todavía no tiene cuenta? ', h('button', { clase: 'enlace', type: 'button', onclick: crearCuenta }, 'Crear una cuenta')),
      !instalada() && h('button', { clase: 'enlace instalar', type: 'button', onclick: instalar }, 'Instalar en este equipo')]));
  }
  function crearCuenta() {
    portada(formulario([
      h('h1', {}, 'Cree su cuenta'),
      h('p', { clase: 'nota' }, 'Un administrador debe aprobarla antes de que pueda ver resultados.'),
      campo('Correo', { name: 'email', type: 'email', autocomplete: 'username' }),
      campo('Contraseña (10 caracteres o más)', { name: 'password', type: 'password', minlength: 10, autocomplete: 'new-password' })
    ], 'Crear cuenta', async function (d) {
      var s = await auth('signup', d);
      if (!s.access_token) return entrar('Le enviamos un correo para confirmar su cuenta. Después, ingrese aquí.');
      guardar(s); await arrancar();
    }, h('p', { clase: 'cambio' }, '¿Ya tiene cuenta? ', h('button', { clase: 'enlace', type: 'button', onclick: function () { entrar(); } }, 'Ingresar'))));
  }
  function pedirAcceso() {
    portada(formulario([
      h('h1', {}, 'Solicite su acceso'),
      campo('Nombre y apellidos', { name: 'nombre', minlength: 5, maxlength: 120, autocomplete: 'name' }),
      campo('Servicio', { name: 'servicio', minlength: 2, maxlength: 60 }),
      campo('N.º de colegiatura (opcional)', { name: 'colegiatura', maxlength: 20, required: false })
    ], 'Enviar solicitud', async function (d) {
      if (!d.colegiatura) delete d.colegiatura;
      await base('POST', 'lab_usuarios', d); await arrancar();
    }));
  }
  async function arrancar() {
    if (!sesion) return entrar();
    if (vigilar()) return;
    mostrar(cargando('Comprobando su acceso…'));
    try {
      var id = JSON.parse(atob(sesion.a.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).sub;
      yo = (await base('GET', 'lab_usuarios?select=id,nombre,servicio,rol,activo,denegado&id=eq.' + id))[0] || null;
    } catch (e) {
      // Sin internet, la sesión mantenida se conserva y se puede reintentar.
      if (sesion && sesion.m && e.tipo !== 'sesion') return portada(h('div', { clase: 'acceso' }, h('h1', {}, 'No se pudo comprobar su acceso'),
        h('p', {}, e.message), h('button', { clase: 'boton', onclick: arrancar }, 'Intentar de nuevo')));
      return salir(e.tipo ? e.message : 'No se pudo comprobar su acceso. Intente de nuevo.');
    }
    menu();
    if (!yo) return pedirAcceso();
    if (yo.denegado) return portada(h('div', { clase: 'acceso' }, h('h1', {}, 'Cuenta sin acceso'),
      h('p', {}, 'Si cree que es un error, comuníquese con el laboratorio.')));
    if (!yo.activo) return portada(h('div', { clase: 'acceso' }, h('h1', {}, 'Solicitud enviada'),
      h('p', {}, 'Un administrador del laboratorio debe aprobar su acceso.'),
      h('button', { clase: 'boton', onclick: arrancar }, 'Comprobar de nuevo')));
    buscador();
  }
  function menu() {
    var ver = sesion && yo && yo.activo;
    $('menu').replaceChildren.apply($('menu'), sesion ? [
      ver && h('button', { 'data-s': 'pacientes', onclick: function () { turno++; buscador(); } }, 'Pacientes'),
      ver && yo.rol === 'admin' && [h('button', { 'data-s': 'revision', onclick: revision }, 'Revisión'), h('button', { 'data-s': 'accesos', onclick: accesos }, 'Accesos')],
      ver && h('span', { clase: 'quien' }, h('b', {}, yo.nombre), h('small', {}, yo.servicio)),
      h('button', { clase: 'salir', onclick: function () { salir(); } }, 'Salir')
    ].flat().filter(Boolean) : []);
  }
  function seccion(s) {
    [].forEach.call($('menu').querySelectorAll('[data-s]'), function (b) {
      if (b.dataset.s === s) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    if (s !== 'accesos') contarSolicitudes();      // allí el número sale de la misma lista
  }
  /** Número rojo junto a Accesos: cuántas personas esperan aprobación. Si no se puede
   *  contar, queda como estaba y no interrumpe. */
  async function contarSolicitudes() {
    if (!sesion || !yo || !yo.activo || yo.rol !== 'admin') return;
    try { numero((await base('GET', 'lab_usuarios?select=id&activo=is.false&denegado=is.false')).length); }
    catch (e) { if (!sesion && yo) olvidar(); }      // salió en otra ventana
  }
  /** denegado: el administrador rechazó la solicitud o quitó el acceso. */
  function espera(u) { return !u.activo && !u.denegado; }
  function numero(n) {
    var b = $('menu').querySelector('[data-s=accesos]'); if (!b) return;
    b.replaceChildren('Accesos'); b.removeAttribute('aria-label');
    if (n) { b.append(h('span', { clase: 'numero' }, n)); b.setAttribute('aria-label', 'Accesos: ' + plural(n, 'solicitud pendiente', 'solicitudes pendientes')); }
  }
  /* ---------- búsqueda ---------- */
  function buscador() {
    seccion('pacientes');
    var zona = h('div', { clase: 'zona' }), entrada = h('input', { id: 'q', type: 'search', name: 'q', oninput: alEscribir, autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', enterkeyhint: 'search', maxlength: 80 });
    entrada.value = ultima.q;
    var boton = h('button', { clase: 'boton', type: 'submit' }, 'Buscar');
    var limpiar = h('button', { type: 'button', 'aria-label': 'Limpiar la búsqueda', onclick: function () {
      turno++; ultima = { q: '', r: null };      // si había una búsqueda en camino, se descarta
      entrada.value = ''; boton.disabled = false; alEscribir(); zona.replaceChildren(ayuda()); anunciar('Búsqueda limpia'); entrada.focus();
    } }, 'Limpiar');
    function alEscribir() { limpiar.hidden = !entrada.value; }
    alEscribir();
    var f = h('form', { clase: 'banda', role: 'search', onsubmit: async function (ev) {
      ev.preventDefault();
      var q = entrada.value.trim(), n = ++turno; if (!q) return entrada.focus();
      boton.disabled = true; entrada.blur(); zona.replaceChildren(cargando('Buscando…')); anunciar('Buscando');
      try {
        var r = await pedir({ accion: 'buscar', q: q });
        if (n !== turno) return;
        ultima = { q: q, r: r };
        if (r.paciente) return verFicha(r.paciente, r);
        zona.replaceChildren(resultados(r));
      } catch (e) { var m = fallo(e); if (m && n === turno) zona.replaceChildren(h('p', { clase: 'error', role: 'alert' }, m)); }
      boton.disabled = false;
    } }, h('h1', {}, 'Buscar paciente'), h('div', { clase: 'buscador' }, h('div', { clase: 'campo' },
      h('label', { for: 'q' }, 'Apellidos, DNI u otro documento, historia clínica o código'), h('div', { clase: 'clave' }, entrada, limpiar)), boton));
    zona.append(ultima.r ? resultados(ultima.r) : ayuda());
    mostrar(f, zona);
    if (!ultima.r) entrada.focus();
  }
  function ayuda() {
    var l = [['Apellidos y nombres', 'Uno o varios, en cualquier orden. No hacen falta tildes y basta el inicio de cada palabra.'],
      ['Documento', 'DNI, carné de extranjería u otro número, completo.'],
      ['Historia clínica', 'El número tal como figura en el registro.'],
      ['Código de laboratorio', 'El número de la atención en el mes.']];
    return h('section', { clase: 'ayuda' }, h('h2', {}, 'Con qué puede buscar'), h('dl', {}, l.map(function (x) { return h('div', {}, h('dt', {}, x[0]), h('dd', {}, x[1])); })),
      h('p', { clase: 'nota' }, 'Los resultados se leen del registro del laboratorio, que se revisa cada 3 minutos.'));
  }
  function resultados(r) {
    anunciar(plural(r.total, 'paciente encontrado', 'pacientes encontrados'));
    var pie = h('p', { clase: 'nota' }, 'Registro de ' + r.meses.map(mes).join(', ') + ', leído a las ' + hora(r.leido) + '.');
    if (!r.total) return h('div', { clase: 'panel' }, avisos(r.avisos), h('p', {}, 'No hay pacientes con ese dato. Pruebe con un solo apellido: el documento puede faltar o estar mal escrito en el registro.'), pie);
    return h('div', { clase: 'panel' }, avisos(r.avisos),
      h('h2', {}, plural(r.total, 'paciente', 'pacientes')),
      r.total > r.pacientes.length && h('p', { clase: 'nota' }, 'Se muestran los ' + r.pacientes.length + ' más recientes. Escriba más datos para precisar.'),
      listaPacientes(r.pacientes), pie);
  }
  function listaPacientes(l) {
    return h('ul', { clase: 'lista' }, l.map(function (p) {
      return h('li', {}, h('button', { clase: 'fila', type: 'button', onclick: function () { abrir(p.id); } },
        h('strong', {}, p.nombre), h('span', { clase: 'der' }, p.fecha ? fecha(p.fecha) : 'Sin fecha'),
        h('span', {}, [p.doc || 'Sin documento', p.edad && 'Edad ' + p.edad, p.motivo && 'Coincide: ' + p.motivo].filter(Boolean).join(' · ')),
        h('span', { clase: 'der' }, plural(p.atenciones, 'atención', 'atenciones')),
        h('span', { clase: 'tags' }, p.areas.map(tag))));
    }));
  }
  /** Servicio: siempre con su nombre; el color solo ayuda a ubicarlo rápido. */
  function tag(area) { return h('span', { clase: 'tag a-' + area.slice(0, 4).toLowerCase() }, area === 'Otros' ? 'Servicio sin ubicar' : area); }

  /* ---------- paciente ---------- */
  async function abrir(id) {
    var n = ++turno; dentro(); mostrar(cargando('Abriendo resultados…'));
    try {
      var r = await pedir({ accion: 'paciente', id: id });
      if (n === turno) verFicha(r.paciente, r);
    } catch (e) {
      var m = fallo(e);
      if (m && n === turno) mostrar(h('div', { clase: 'panel' }, h('p', { clase: 'error', role: 'alert' }, m), h('button', { clase: 'boton', onclick: buscador }, 'Volver a la búsqueda')));
    }
  }
  function verFicha(p, r) { dentro(); seccion('pacientes'); mostrar(ficha(p, r)); vista.focus({ preventScroll: true }); anunciar('Resultados de ' + p.nombre); }
  function avisos(l) { return l && l.length > 0 && h('ul', { clase: 'avisos' }, l.map(function (a) { return h('li', {}, a); })); }
  function dato(t, v) { return v && h('span', {}, t + ' ', h('b', {}, v)); }
  function cuando(a) {
    if (a.fecha) return dia(a.fecha);
    var c = a.cerca || [];
    return c[0] && c[1] ? 'Sin fecha exacta, entre el ' + fecha(c[0]) + ' y el ' + fecha(c[1]) : 'Sin fecha, registro de ' + mes(a.mes);
  }
  function llano(s) { return s.normalize('NFD').replace(/[^a-z]/gi, '').toLowerCase(); }
  function examenes(a) { return a.grupos.reduce(function (n, g) { return n + g.items.length; }, 0); }

  /** Una sola lista, de lo más reciente a lo más antiguo, separada por día. Los
   *  botones dejan ver un solo servicio sin perder el orden. */
  var ORDEN = ['Emergencia', 'Hospitalización', 'Consultorio externo', 'Obstetricia', 'Particular', 'Exonerado', 'Otros'];
  function ficha(p, r) {
    var at = p.atenciones, dias = [], tarjetas = at.map(function (a) { return atencion(p, a); });
    at.forEach(function (a, i) {
      var t = cuando(a), d = dias[dias.length - 1];
      if (!d || d.t !== t) dias.push(d = { t: t, l: [] });
      d.l.push(i);
    });
    var bloques = dias.map(function (d) { return h('section', { clase: 'dia' }, h('h2', {}, d.t), d.l.map(function (i) { return tarjetas[i]; })); });
    var filas = at.map(function (a, i) {
      return h('li', {}, h('button', { type: 'button', onclick: function () { tarjetas[i].scrollIntoView(); tarjetas[i].focus({ preventScroll: true }); } },
        h('b', {}, a.fecha ? fecha(a.fecha) : 'Sin fecha'), h('span', {}, a.hora), a.areas.map(tag),
        h('small', {}, examenes(a) ? plural(examenes(a), 'resultado', 'resultados') : 'Sin resultados')));
    });
    function filtrar(x) {
      at.forEach(function (a, i) { tarjetas[i].hidden = filas[i].hidden = !!x && a.areas.indexOf(x) < 0; });
      dias.forEach(function (d, k) { bloques[k].hidden = d.l.every(function (i) { return tarjetas[i].hidden; }); });
    }
    var ahora = new Date().toLocaleString('es-PE', { dateStyle: 'short', timeStyle: 'short', hour12: false });
    return [
      h('button', { clase: 'enlace no-imprimir', type: 'button', onclick: buscador }, 'Volver a la búsqueda'),
      h('p', { clase: 'solo-impreso membrete' }, dibujo('emblema'), h('span', {}, nombreHospital(), 'Laboratorio. Reporte de consulta')),
      h('header', { clase: 'paciente' }, h('h1', {}, p.nombre),
        h('p', { clase: 'datos' }, p.doc ? dato(p.doc.tipo, p.doc.numero) : h('b', {}, 'Sin documento de identidad'), dato('Edad', p.edad), dato('Historia clínica', p.hcl))),
      avisos((r.avisos || []).concat(p.avisos)),
      p.otros.length > 0 && h('section', { clase: 'panel otros no-imprimir' }, h('h2', {}, 'Podría tener más resultados aquí'),
        h('p', { clase: 'nota' }, 'Estos registros se parecen, pero no se puede asegurar que sean de la misma persona.'), listaPacientes(p.otros)),
      h('div', { clase: 'historia' + (at.length > 1 ? ' con-indice' : '') },
        at.length > 1 && h('details', { clase: 'indice no-imprimir', open: matchMedia('(min-width: 62rem)').matches },
          h('summary', {}, plural(at.length, 'atención', 'atenciones')), h('ul', {}, filas)),
        h('div', { clase: 'dias' }, porServicio(p, filtrar), bloques)),
      h('div', { clase: 'nota pie' },
        h('p', {}, 'Copia del registro del laboratorio, leído a las ' + hora(r.leido) + '. El registro no incluye unidades ni valores de referencia. No reemplaza al informe firmado.'),
        h('p', {}, 'Los resultados de VIH nunca se muestran aquí. Solicítelos directamente al laboratorio.'),
        h('p', { clase: 'solo-impreso' }, 'Emitido por ' + yo.nombre + ' (' + yo.servicio + ') el ' + ahora + '.'))
    ];
  }
  function porServicio(p, filtrar) {
    var cuantas = function (x) { return p.atenciones.filter(function (a) { return !x || a.areas.indexOf(x) >= 0; }).length; };
    var hay = ORDEN.filter(cuantas), nota = h('p', { clase: 'nota', role: 'status' });
    var botones = hay.length > 1 ? [''].concat(hay).map(function (x) {
      return h('button', { clase: 'opcion', type: 'button', 'aria-pressed': String(!x), onclick: function (ev) {
        botones.forEach(function (b) { b.setAttribute('aria-pressed', String(b === ev.currentTarget)); });
        filtrar(x);
        nota.textContent = x ? 'Solo ' + (x === 'Otros' ? 'servicio sin ubicar' : x) + ': ' + cuantas(x) + ' de ' + plural(p.atenciones.length, 'atención', 'atenciones') + ' del paciente.' : '';
      } }, (x === 'Otros' ? 'Sin ubicar' : x || 'Todos') + ' (' + cuantas(x) + ')');
    }) : [];
    if (p.atenciones.length < 2) return null;
    return h('div', { clase: 'servicios' },
      h('div', { clase: 'opciones no-imprimir' }, botones.length > 0 && h('div', { clase: 'opciones', role: 'group', 'aria-label': 'Ver por servicio' }, botones),
        h('button', { clase: 'boton claro', type: 'button', onclick: function (ev) { imprimir(p, null, ev.currentTarget); } }, 'Imprimir lo mostrado')), nota);
  }

  /** La orina se anota en una sola celda, con barras: AMA/LT/6/1025. Se separa para
   *  leerla mejor, sin cambiar ni una letra: el significado lo tiene que dar el laboratorio. */
  function partes(x) {
    if (!/^(examenfisicoquimico|sedimentourinario|gramsc)$/.test(x.clave) || x.valor.indexOf('/') < 0) return x.valor;
    var l = x.valor.split('/');
    return l.map(function (t, i) { return [h('span', { clase: 'parte' }, t.trim(), i < l.length - 1 && h('i', {}, ' /')), ' ']; });
  }

  function atencion(p, a) {
    var cuerpo = h('article', { clase: 'panel atencion', tabindex: '-1' },
      h('div', { clase: 'cabeza' },
        h('h3', {}, a.areas.map(tag), h('span', { clase: a.hora ? 'hora' : 'sin-hora' }, a.hora || 'Hora no anotada')),
        h('p', { clase: 'datos' }, dato('Código', a.codigo), a.areas.map(llano).indexOf(llano(a.servicio)) < 0 && dato('Servicio', a.servicio), dato('Semanas de gestación', a.eg)),
        h('button', { clase: 'boton claro no-imprimir', type: 'button', 'aria-label': 'Imprimir solo esta atención, ' + cuando(a), onclick: function (ev) { imprimir(p, cuerpo, ev.currentTarget); } }, 'Imprimir')),
      avisos(a.avisos),
      a.grupos.length > 0 && h('div', { clase: 'grupos' }, a.grupos.map(function (g) {
        return h('table', {}, h('caption', {}, h('span', { clase: 'tapa t-' + g.nombre.slice(0, 4).toLowerCase() }), g.nombre),
          h('thead', { clase: 'oculto' }, h('tr', {}, h('th', { scope: 'col' }, 'Examen'), h('th', { scope: 'col' }, 'Resultado'))),
          h('tbody', {}, g.items.map(function (x) {
            return h('tr', {}, h('th', { scope: 'row' }, x.nombre),
              h('td', {}, partes(x), x.aviso && h('small', { clase: 'ojo' }, x.aviso)));
          })));
      })),
      !a.grupos.length && h('p', {}, 'Todavía no hay resultados en el registro para esta atención.'),
      a.obs.length > 0 && h('p', {}, 'Observación: ' + a.obs.join(' · ')),
      a.faltan.length > 0 && h('div', { clase: 'faltan' }, h('h4', {}, 'Pedidos sin resultado en el registro'), h('p', {}, a.faltan.join(' · '))));
    return cuerpo;
  }

  async function imprimir(p, una, boton) {
    boton.disabled = true;
    try {
      await pedir({ accion: 'informe', id: p.id });
      document.querySelectorAll('.atencion').forEach(function (x) { x.classList.toggle('no-elegida', !!una && x !== una); });
      window.print();
      if (APPLE && instalada() && !boton.parentNode.querySelector('.sin-impresora')) boton.after(h('p', { clase: 'nota no-imprimir sin-impresora' }, 'Si no se abre la impresión, entre a la página desde Safari e imprima ahí.'));
    } catch (e) { var m = fallo(e); if (m) boton.after(h('p', { clase: 'error', role: 'alert' }, m)); }
    boton.disabled = false;
  }

  /* ---------- revisión del Excel (administrador) ---------- */
  /** Abreviaturas de orina más usadas en diciembre de 2026. El significado es una
   *  suposición por confirmar: por eso solo sale en Revisión, nunca en una ficha. */
  var SIGLAS = [
    ['Examen físico-químico', [['A, AM, AMA', 'Amarillo'], ['AC', 'Amarillo claro'], ['AO', 'Amarillo oscuro'], ['AP', 'Amarillo pajizo'], ['AMB', 'Ámbar'],
      ['LT, LTB', 'Ligeramente turbio'], ['TB', 'Turbio'], ['T', '¿Turbio o transparente?'], ['L+', 'Leucocitos'], ['S+', 'Sangre'], ['P+', 'Proteínas'],
      ['G+', 'Glucosa'], ['C+', 'Cuerpos cetónicos'], ['N+', 'Nitritos'], ['B+', 'Bilirrubina'], ['U+', 'Urobilinógeno'], ['AA+', 'Ácido ascórbico']]],
    ['Sedimento urinario', [['CEE, CE ESC, CESC', 'Células epiteliales escasas'], ['CER, CERC, CE REGC', 'Células epiteliales en regular cantidad'], ['CEA, CE ABUND', 'Células epiteliales abundantes'],
      ['L 8-10', 'Leucocitos, 8 a 10 por campo'], ['H 2-3', 'Hematíes, 2 a 3 por campo'], ['UA', 'Uratos amorfos'], ['FM', 'Filamento mucoide'], ['FA', '¿Fosfatos amorfos?'], ['LEV', 'Levaduras']]],
    ['Gram sin centrifugar', [['NG', 'No se observan gérmenes'], ['NEG', '¿Lo mismo que NG?'], ['BGN', 'Bacilos gramnegativos'], ['CGP', 'Cocos grampositivos'], ['ESC o E, antes o después', 'Escasos'], ['RC o R', 'Regular cantidad']]]
  ];
  async function revision() {
    var n = ++turno; dentro(); seccion('revision'); mostrar(cargando('Revisando el Excel…'));
    try {
      var r = await pedir({ accion: 'revision' });
      if (n !== turno) return;
      mostrar(h('button', { clase: 'enlace no-imprimir', type: 'button', onclick: buscador }, 'Volver a la búsqueda'),
        h('div', { clase: 'panel' },
          h('div', { clase: 'cabeza' }, h('h1', {}, 'Revisión del Excel del laboratorio'), h('button', { clase: 'boton claro no-imprimir', type: 'button', onclick: function () { window.print(); } }, 'Imprimir')),
          h('p', {}, 'Registro de ' + mes(r.mes) + ', leído a las ' + hora(r.leido) + ': ' + plural(r.atenciones, 'atención', 'atenciones') + ', ' + plural(r.pacientes, 'paciente', 'pacientes') + ' y ' + plural(r.resultados, 'resultado', 'resultados') + '. Cada resultado está en la ficha de un paciente.'),
          h('p', { clase: 'nota' }, 'Esta lista no incluye nombres, documentos ni resultados de pacientes.'), avisos(r.avisos)),
        r.historial && historial(r.historial),
        h('div', { clase: 'panel' }, h('h2', {}, 'Para preguntar en el laboratorio'),
          h('ol', { clase: 'preguntas' },
            r.examenes.length > 0 && h('li', {}, '¿Dónde se anota el resultado de estos exámenes? Se piden, pero en el Excel casi nunca aparece.',
              h('table', { clase: 'cuenta' }, h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Examen'), h('th', { scope: 'col' }, 'Pedidos'), h('th', { scope: 'col' }, 'Sin resultado'))),
                h('tbody', {}, r.examenes.map(function (e) { return h('tr', {}, h('th', { scope: 'row' }, e.examen), h('td', {}, miles(e.pedidos)), h('td', {}, miles(e.sin))); })))),
            h('li', {}, '¿Cómo se registra a un recién nacido? Algunos están sin documento y otros tienen 8 dígitos: ¿es el DNI del bebé, el de la madre o el número del CNV?'),
            h('li', {}, '¿Cómo se registra a un extranjero? El Excel solo tiene la columna DNI. ¿Se puede escribir el carné completo, con sus ceros?'),
            h('li', {}, 'Si un resultado se corrige después de anotarlo, ¿cómo se marca en el Excel?'),
            h('li', {}, '¿Qué significa cada abreviatura de orina? Lo de la segunda columna es una suposición: corríjala a mano donde haga falta.',
              SIGLAS.map(function (g) { return h('table', { clase: 'cuenta siglas' }, h('caption', {}, g[0]),
                h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'En el Excel'), h('th', { scope: 'col' }, '¿Significa esto?'), h('th', { scope: 'col' }, 'Corrección'))),
                h('tbody', {}, g[1].map(function (s) { return h('tr', {}, h('th', { scope: 'row' }, s[0]), h('td', {}, s[1]), h('td', {})); }))); })))),
        h('div', { clase: 'panel' }, h('h2', {}, 'Celdas para revisar'),
          h('p', { clase: 'nota' }, 'El número es la fila. Si lleva letras delante, es la celda: N200 es la columna N, fila 200.'),
          r.temas.map(function (x) {
            return h('section', { clase: 'tema' }, h('h3', {}, x.titulo + ' (' + miles(x.n) + ')'), h('p', {}, x.texto),
              x.lugares.map(function (l) { return h('p', { clase: 'lugares' }, h('b', {}, l.hoja + ': '), l.lista.join(', ')); }));
          })));
    } catch (e) { var m = fallo(e); if (m) mostrar(h('div', { clase: 'panel' }, h('p', { clase: 'error', role: 'alert' }, m), h('button', { clase: 'boton', onclick: buscador }, 'Volver a la búsqueda'))); }
  }

  /** Los meses guardados en la base de datos. Solo cantidades. */
  function historial(x) {
    var err = h('p', { clase: 'error', role: 'alert' });
    return h('div', { clase: 'panel no-imprimir' }, h('h2', {}, 'Historial guardado'),
      avisos([x.falta && 'Falta agregar el Excel de ' + mes(x.falta) + '. Mientras tanto, sus resultados no se ven ni se guardan.',
        x.activo && x.fallo && 'La última copia no se pudo guardar: ' + x.fallo + '. Se reintenta cada minuto.'].filter(Boolean)),
      !x.activo ? [
        h('p', {}, 'Todavía no se guarda. Al activarlo, los resultados de cada mes se copian a la base de datos y siguen disponibles cuando el laboratorio cambie de Excel.'),
        h('p', { clase: 'nota' }, 'El Excel no se modifica. No se guardan pruebas de VIH, teléfonos ni direcciones.'), err,
        h('button', { clase: 'boton', type: 'button', onclick: async function (ev) {
          var b = ev.currentTarget; b.disabled = true; err.textContent = '';
          try { await pedir({ accion: 'vincular' }); revision(); }
          catch (e) { var m = fallo(e); if (m) err.textContent = m; b.disabled = false; }
        } }, 'Activar el historial')]
      : !x.meses.length ? h('p', {}, 'Activado. La primera copia tarda unos minutos: vuelva a abrir esta página para verla.')
      : [h('table', { clase: 'cuenta meses' }, h('thead', {}, h('tr', {}, ['Mes', 'Atenciones', 'Resultados', 'Corregidas'].map(function (t) { return h('th', { scope: 'col' }, t); }))),
          h('tbody', {}, x.meses.map(function (m) { return h('tr', {}, h('th', { scope: 'row' }, mes(m.mes), m.congelado && h('small', {}, 'El Excel perdió filas: se conservan las guardadas')),
            h('td', {}, miles(m.atenciones)), h('td', {}, miles(m.resultados)), h('td', {}, miles(m.corregidas))); }))),
        h('p', { clase: 'nota' }, 'Última copia: ' + new Date(x.meses.map(function (m) { return m.guardado; }).sort().pop()).toLocaleString('es-PE', { dateStyle: 'short', timeStyle: 'short', hour12: false }) + '. Corregidas: filas que el laboratorio cambió o quitó; la versión anterior queda guardada.')]);
  }

  /* ---------- accesos (administrador) ---------- */
  async function accesos() {
    var n = ++turno; dentro(); seccion('accesos'); mostrar(cargando('Cargando accesos…'));
    try {
      var l = await Promise.all([
        base('GET', 'lab_usuarios?select=id,nombre,servicio,correo,colegiatura,rol,activo,denegado&order=denegado,activo,nombre'),
        base('GET', 'lab_auditoria?select=creado,accion,detalle,lab_usuarios(nombre)&order=creado.desc&limit=50')]);
      if (n !== turno) return;
      numero(l[0].filter(espera).length);
      var err = h('p', { clase: 'error', role: 'alert' });
      var permiso = function (u, dar, texto) {
        return h('button', { clase: 'boton ' + (dar ? '' : 'claro'), 'aria-label': texto + ': ' + u.nombre, onclick: async function (ev) {
          ev.target.disabled = true;
          try { await base('PATCH', 'lab_usuarios?id=eq.' + u.id, { activo: dar, denegado: !dar }); accesos(); }
          catch (e) { var m = fallo(e); if (m) err.textContent = m; ev.target.disabled = false; }
        } }, texto);
      };
      mostrar(h('button', { clase: 'enlace', onclick: buscador }, 'Volver a la búsqueda'),
        h('div', { clase: 'panel' }, h('h1', {}, 'Accesos'),
          h('p', { clase: 'nota' }, 'El correo no se verifica al crear la cuenta. Antes de aprobar, confirme con la persona que la cuenta es suya.'),
          err, h('ul', { clase: 'lista' }, l[0].map(function (u) {
          return h('li', {}, h('div', { clase: 'fila' },
            h('strong', {}, u.nombre), h('span', { clase: 'der' }, u.activo ? (u.rol === 'admin' ? 'Administrador' : 'Aprobado') : espera(u) ? 'Pendiente' : 'Sin acceso'),
            h('span', {}, [u.servicio, u.correo, u.colegiatura && 'Colegiatura ' + u.colegiatura].filter(Boolean).join(' · ')),
            u.id !== yo.id && h('div', { clase: 'permisos' },
              espera(u) && [permiso(u, true, 'Aprobar'), permiso(u, false, 'Rechazar')],
              u.activo && permiso(u, false, 'Quitar acceso'), u.denegado && permiso(u, true, 'Dar acceso'))));
        }))),
        h('div', { clase: 'panel' }, h('h2', {}, 'Últimas consultas'),
          l[1].length ? h('ul', { clase: 'lista' }, l[1].map(function (a) {
            return h('li', {}, h('div', { clase: 'fila' },
              h('strong', {}, a.lab_usuarios ? a.lab_usuarios.nombre : ''), h('span', { clase: 'der' }, new Date(a.creado).toLocaleString('es-PE', { dateStyle: 'short', timeStyle: 'short', hour12: false })),
              h('span', {}, { buscar: 'Buscó: ', ver: 'Vio a: ', informe: 'Imprimió: ' }[a.accion] + a.detalle)));
          })) : h('p', { clase: 'nota' }, 'Aún no hay consultas.')));
    } catch (e) { var m = fallo(e); if (m) mostrar(h('div', { clase: 'panel' }, h('p', { clase: 'error', role: 'alert' }, m), h('button', { clase: 'boton', onclick: buscador }, 'Volver a la búsqueda'))); }
  }

  $('inicio').addEventListener('click', function (ev) { ev.preventDefault(); if (yo && yo.activo) { ultima = { q: '', r: null }; turno++; buscador(); } });
  $('demo').hidden = !C.DEMO;
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(function () {});
  arrancar();
})();
