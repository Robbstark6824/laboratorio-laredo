/* Laboratorio · Hospital de Laredo — consulta de resultados (solo lectura).
   Los datos de pacientes viven solo en la memoria de la página: no se guardan
   en el equipo, y la sesión se borra al cerrar la pestaña. */
(function () {
  'use strict';
  var C = window.CONFIG, $ = function (id) { return document.getElementById(id); };
  var vista = $('vista'), LLAVE = 'lab.sesion', INACTIVIDAD = 15 * 60000;
  var sesion = JSON.parse(sessionStorage.getItem(LLAVE) || 'null');
  var yo = null, ultima = { q: '', r: null }, reloj = 0, turno = 0;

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
    window.scrollTo(0, 0);
  }
  function anunciar(t) { $('anuncio').textContent = t; }
  function cargando(t) { return h('p', { clase: 'cargando' }, t); }
  function fecha(iso) { return iso ? iso.split('-').reverse().join('/') : 'Sin fecha'; }
  function hora(iso) { return new Date(iso).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit', hour12: false }); }
  function plural(n, uno, varios) { return n + ' ' + (n === 1 ? uno : varios); }
  function mes(m) {
    return /^\d{4}-\d\d$/.test(m) ? new Date(m + '-15T12:00').toLocaleDateString('es-PE', { month: 'long', year: 'numeric' }) : m;
  }

  /* ---------- sesión ---------- */
  function guardar(s) {
    sesion = s && { a: s.access_token, r: s.refresh_token, v: Date.now() + (s.expires_in || 3600) * 1000 };
    if (sesion) sessionStorage.setItem(LLAVE, JSON.stringify(sesion)); else sessionStorage.removeItem(LLAVE);
  }
  function salir(motivo) {
    if (sesion) fetch(C.SB_URL + '/auth/v1/logout', { method: 'POST', headers: cab(sesion.a) }).catch(function () {});
    guardar(null); yo = null; ultima = { q: '', r: null }; turno++;
    entrar(motivo);
  }
  function cab(jwt) {
    var c = { apikey: C.SB_KEY, 'Content-Type': 'application/json' };
    if (jwt) c.Authorization = 'Bearer ' + jwt;
    return c;
  }
  async function auth(ruta, cuerpo) {
    var r = await fetch(C.SB_URL + '/auth/v1/' + ruta, { method: 'POST', headers: cab(), body: JSON.stringify(cuerpo) });
    var d = await r.json().catch(function () { return {}; });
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
    if (!sesion) throw vencida();
    if (sesion.v - Date.now() < 60000) {
      try { guardar(await auth('token?grant_type=refresh_token', { refresh_token: sesion.r })); } catch (e) { throw vencida(); }
    }
    return sesion.a;
  }
  function vencida() { var e = new Error('Su sesión venció. Vuelva a ingresar.'); e.tipo = 'sesion'; return e; }

  async function base(metodo, ruta, cuerpo) {
    var c = cab(await jwt()); c.Prefer = 'return=representation';
    if (metodo === 'POST') c.Prefer = 'return=minimal';
    var r = await fetch(C.SB_URL + '/rest/v1/' + ruta, { method: metodo, headers: c, body: cuerpo && JSON.stringify(cuerpo) });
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
  function vigilar() {
    clearTimeout(reloj);
    if (sesion) reloj = setTimeout(function () { salir('La sesión se cerró por 15 minutos sin uso.'); }, INACTIVIDAD);
  }

  /* ---------- formularios ---------- */
  function formulario(campos, texto, accion, extra) {
    var err = h('p', { clase: 'error', role: 'alert' }), b = h('button', { clase: 'boton', type: 'submit' }, texto);
    var f = h('form', { clase: 'panel', onsubmit: async function (ev) {
      ev.preventDefault(); err.textContent = ''; b.disabled = true;
      try { await accion(Object.fromEntries(new FormData(f))); }
      catch (e) { var m = fallo(e); if (m) err.textContent = m; }
      b.disabled = false;
    } }, campos, err, b, extra);
    return f;
  }
  function campo(texto, props) { return h('label', {}, texto, h('input', Object.assign({ required: true }, props))); }

  function entrar(aviso) {
    menu();
    if (!C.API || !C.SB_URL || !C.SB_KEY) {
      return mostrar(h('div', { clase: 'panel angosto' }, h('h1', {}, 'Falta configurar'), h('p', {}, 'Complete app/config.js como indica LEEME.md.')));
    }
    mostrar(h('div', { clase: 'angosto' }, formulario([
      h('h1', {}, 'Resultados de laboratorio'),
      aviso && h('p', { clase: 'nota', role: 'status' }, aviso),
      campo('Correo', { name: 'email', type: 'email', autocomplete: 'username' }),
      campo('Contraseña', { name: 'password', type: 'password', autocomplete: 'current-password' })
    ], 'Ingresar', async function (d) { guardar(await auth('token?grant_type=password', d)); await arrancar(); },
    [h('button', { clase: 'enlace', type: 'button', onclick: crearCuenta }, 'Crear una cuenta'),
      C.DEMO && h('button', { clase: 'boton claro', type: 'button', onclick: async function () { guardar(await auth('token?grant_type=password', { demo: true })); arrancar(); } }, 'Entrar a la demostración')])));
  }
  function crearCuenta() {
    mostrar(h('div', { clase: 'angosto' }, formulario([
      h('h1', {}, 'Crear una cuenta'),
      h('p', { clase: 'nota' }, 'Un administrador debe aprobarla antes de que pueda ver resultados.'),
      campo('Correo', { name: 'email', type: 'email', autocomplete: 'username' }),
      campo('Contraseña (10 caracteres o más)', { name: 'password', type: 'password', minlength: 10, autocomplete: 'new-password' })
    ], 'Crear cuenta', async function (d) {
      var s = await auth('signup', d);
      if (!s.access_token) return entrar('Le enviamos un correo para confirmar su cuenta. Después, ingrese aquí.');
      guardar(s); await arrancar();
    }, h('button', { clase: 'enlace', type: 'button', onclick: function () { entrar(); } }, 'Ya tengo cuenta'))));
  }
  function pedirAcceso() {
    mostrar(h('div', { clase: 'angosto' }, formulario([
      h('h1', {}, 'Solicitar acceso'),
      campo('Nombre y apellidos', { name: 'nombre', minlength: 5, maxlength: 120, autocomplete: 'name' }),
      campo('Servicio', { name: 'servicio', minlength: 2, maxlength: 60 }),
      campo('N.º de colegiatura (opcional)', { name: 'colegiatura', maxlength: 20, required: false })
    ], 'Enviar solicitud', async function (d) {
      if (!d.colegiatura) delete d.colegiatura;
      await base('POST', 'lab_usuarios', d); await arrancar();
    })));
  }

  async function arrancar() {
    if (!sesion) return entrar();
    vigilar(); mostrar(cargando('Comprobando su acceso…'));
    try {
      var id = JSON.parse(atob(sesion.a.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).sub;
      yo = (await base('GET', 'lab_usuarios?select=id,nombre,servicio,rol,activo&id=eq.' + id))[0] || null;
    } catch (e) { return salir(e.tipo === 'sesion' ? e.message : 'No se pudo comprobar su acceso. Intente de nuevo.'); }
    menu();
    if (!yo) return pedirAcceso();
    if (!yo.activo) return mostrar(h('div', { clase: 'panel angosto' }, h('h1', {}, 'Solicitud enviada'),
      h('p', {}, 'Un administrador del laboratorio debe aprobar su acceso.'),
      h('button', { clase: 'boton', onclick: arrancar }, 'Comprobar de nuevo')));
    buscador();
  }
  function menu() {
    $('menu').replaceChildren.apply($('menu'), sesion ? [
      yo && yo.activo && yo.rol === 'admin' && h('button', { onclick: accesos }, 'Accesos'),
      h('button', { onclick: function () { salir(); } }, 'Salir')
    ].filter(Boolean) : []);
  }

  /* ---------- búsqueda ---------- */
  function buscador() {
    var zona = h('div', { clase: 'zona' }), entrada = h('input', { type: 'search', name: 'q', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', enterkeyhint: 'search', maxlength: 80 });
    entrada.value = ultima.q;
    var boton = h('button', { clase: 'boton', type: 'submit' }, 'Buscar');
    var f = h('form', { clase: 'panel', role: 'search', onsubmit: async function (ev) {
      ev.preventDefault();
      var q = entrada.value.trim(), n = ++turno; if (!q) return entrada.focus();
      boton.disabled = true; zona.replaceChildren(cargando('Buscando…')); anunciar('Buscando');
      try {
        var r = await pedir({ accion: 'buscar', q: q });
        if (n !== turno) return;
        ultima = { q: q, r: r }; zona.replaceChildren(resultados(r));
      } catch (e) { var m = fallo(e); if (m && n === turno) zona.replaceChildren(h('p', { clase: 'error', role: 'alert' }, m)); }
      boton.disabled = false;
    } }, h('h1', {}, 'Buscar paciente'), h('div', { clase: 'buscador' },
      h('label', {}, 'DNI, apellidos, historia clínica o código', entrada), boton));
    if (ultima.r) zona.append(resultados(ultima.r));
    mostrar(f, zona);
    if (!ultima.r) entrada.focus();
  }
  function resultados(r) {
    anunciar(plural(r.total, 'paciente encontrado', 'pacientes encontrados'));
    var pie = h('p', { clase: 'nota' }, 'Registro de ' + r.meses.map(mes).join(', ') + ', leído a las ' + hora(r.leido) + '.');
    if (!r.total) return h('div', { clase: 'panel' }, h('p', {}, 'No hay pacientes con ese dato. Pruebe con el DNI o con un solo apellido.'), pie);
    return h('div', { clase: 'panel' },
      h('h2', {}, plural(r.total, 'paciente', 'pacientes')),
      r.total > r.pacientes.length && h('p', { clase: 'nota' }, 'Se muestran los ' + r.pacientes.length + ' más recientes. Escriba más datos para precisar.'),
      h('ul', { clase: 'lista' }, r.pacientes.map(function (p) {
        return h('li', {}, h('button', { clase: 'fila', onclick: function () { abrir(p.id); } },
          h('strong', {}, p.nombre), h('span', { clase: 'der' }, fecha(p.fecha)),
          h('span', {}, [p.dni ? 'DNI ' + p.dni : 'Sin DNI válido', p.edad && 'Edad ' + p.edad, p.servicio].filter(Boolean).join(' · ')),
          h('span', { clase: 'der' }, plural(p.atenciones, 'atención', 'atenciones'))));
      })), pie);
  }

  /* ---------- paciente ---------- */
  async function abrir(id) {
    var n = ++turno; mostrar(cargando('Abriendo resultados…'));
    try {
      var r = await pedir({ accion: 'paciente', id: id });
      if (n === turno) { mostrar(ficha(r.paciente, r.leido)); vista.focus(); anunciar('Resultados de ' + r.paciente.nombre); }
    } catch (e) {
      var m = fallo(e);
      if (m && n === turno) mostrar(h('div', { clase: 'panel' }, h('p', { clase: 'error', role: 'alert' }, m), h('button', { clase: 'boton', onclick: buscador }, 'Volver a la búsqueda')));
    }
  }
  function avisos(l) { return l.length > 0 && h('ul', { clase: 'avisos' }, l.map(function (a) { return h('li', {}, a); })); }
  function dato(t, v) { return v && h('span', {}, t + ' ', h('b', {}, v)); }

  function ficha(p, leido) {
    var ahora = new Date().toLocaleString('es-PE', { dateStyle: 'short', timeStyle: 'short', hour12: false });
    return [
      h('button', { clase: 'enlace no-imprimir', onclick: buscador }, 'Volver a la búsqueda'),
      h('div', { clase: 'panel' },
        h('p', { clase: 'solo-impreso' }, 'Hospital Distrital de Laredo · Laboratorio · Reporte de consulta'),
        h('div', { clase: 'ficha' },
          h('div', {}, h('h1', {}, p.nombre),
            h('p', { clase: 'datos' }, dato('DNI', p.dni || 'sin dato válido'), dato('Edad', p.edad), dato('Historia clínica', p.hcl))),
          p.atenciones.length > 1 && h('button', { clase: 'boton claro no-imprimir', onclick: function (ev) { imprimir(p, null, ev.target); } }, 'Imprimir todo o guardar PDF')),
        avisos(p.avisos)),
      p.atenciones.map(function (a, i) { return atencion(p, a, i); }),
      h('div', { clase: 'nota' },
        h('p', {}, 'Copia del registro del laboratorio, leído a las ' + hora(leido) + '. El registro no incluye unidades ni valores de referencia. No reemplaza al informe firmado.'),
        h('p', {}, 'Los resultados de VIH nunca se muestran aquí. Solicítelos directamente al laboratorio.'),
        h('p', { clase: 'solo-impreso' }, 'Emitido por ' + yo.nombre + ' (' + yo.servicio + ') el ' + ahora + '.'))
    ];
  }
  function atencion(p, a, i) {
    var cuerpo = h('section', { clase: 'panel atencion' },
      h('div', { clase: 'ficha' },
        h('div', {}, h('h2', {}, a.fecha ? fecha(a.fecha) : 'Sin fecha, registro de ' + mes(a.mes)),
          h('p', { clase: 'datos' }, dato('Código', a.codigo), dato('Servicio', a.servicio), dato('Hora', a.hora), dato('Semanas de gestación', a.eg))),
        h('button', { clase: 'boton claro no-imprimir', onclick: function (ev) { imprimir(p, cuerpo, ev.target); } }, 'Imprimir o guardar PDF')),
      avisos(a.avisos),
      a.grupos.map(function (g) {
        var filas = g.items.map(function (x) {
          var ant = anterior(p, i, x.clave), leve = /^Parece escrito/.test(x.aviso);
          return { x: x, ant: ant, leve: leve };
        }), hayAnt = filas.some(function (f) { return f.ant; });
        return h('table', {}, h('caption', {}, g.nombre),
          h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Examen'), h('th', { scope: 'col' }, 'Resultado'), hayAnt && h('th', { scope: 'col' }, 'Anterior'))),
          h('tbody', {}, filas.map(function (f) {
            return h('tr', {}, h('th', { scope: 'row' }, f.x.nombre),
              h('td', { clase: 'v' }, f.x.valor, f.x.aviso && h('small', { clase: f.leve ? '' : 'ojo' }, f.x.aviso)),
              hayAnt && h('td', { clase: 'ant' }, f.ant && f.ant.valor, f.ant && h('small', {}, f.ant.fecha), f.ant && f.ant.aviso && h('small', { clase: /^Parece escrito/.test(f.ant.aviso) ? '' : 'ojo' }, f.ant.aviso)));
          })));
      }),
      !a.grupos.length && h('p', {}, 'Todavía no hay resultados en el registro para esta atención.'),
      a.obs.length > 0 && h('p', {}, 'Observación: ' + a.obs.join(' · ')),
      a.faltan.length > 0 && h('div', { clase: 'faltan' }, h('h3', {}, 'Pedidos sin resultado en el registro'), h('p', { clase: 'nota' }, a.faltan.join(', '))));
    return cuerpo;
  }
  /** Mismo examen en la atención anterior más cercana (la lista va de reciente a antigua). */
  function anterior(p, i, clave) {
    for (var j = i + 1; j < p.atenciones.length; j++) {
      var gs = p.atenciones[j].grupos;
      for (var g = 0; g < gs.length; g++) for (var k = 0; k < gs[g].items.length; k++) {
        if (gs[g].items[k].clave === clave) return { valor: gs[g].items[k].valor, aviso: gs[g].items[k].aviso, fecha: fecha(p.atenciones[j].fecha) };
      }
    }
    return null;
  }
  async function imprimir(p, una, boton) {
    boton.disabled = true;
    try {
      await pedir({ accion: 'informe', id: p.id });
      document.querySelectorAll('.atencion').forEach(function (x) { x.classList.toggle('no-elegida', !!una && x !== una); });
      window.print();
    } catch (e) { var m = fallo(e); if (m) boton.after(h('p', { clase: 'error', role: 'alert' }, m)); }
    boton.disabled = false;
  }

  /* ---------- accesos (administrador) ---------- */
  async function accesos() {
    var n = ++turno; mostrar(cargando('Cargando accesos…'));
    try {
      var l = await Promise.all([
        base('GET', 'lab_usuarios?select=id,nombre,servicio,correo,colegiatura,rol,activo&order=activo,nombre'),
        base('GET', 'lab_auditoria?select=creado,accion,detalle,lab_usuarios(nombre)&order=creado.desc&limit=50')]);
      if (n !== turno) return;
      var err = h('p', { clase: 'error', role: 'alert' });
      mostrar(h('button', { clase: 'enlace', onclick: buscador }, 'Volver a la búsqueda'),
        h('div', { clase: 'panel' }, h('h1', {}, 'Accesos'),
          h('p', { clase: 'nota' }, 'El correo no se verifica al crear la cuenta. Antes de aprobar, confirme con la persona que la cuenta es suya.'),
          err, h('ul', { clase: 'lista' }, l[0].map(function (u) {
          return h('li', {}, h('div', { clase: 'fila' },
            h('strong', {}, u.nombre), h('span', { clase: 'der' }, u.activo ? (u.rol === 'admin' ? 'Administrador' : 'Aprobado') : 'Pendiente'),
            h('span', {}, [u.servicio, u.correo, u.colegiatura && 'Colegiatura ' + u.colegiatura].filter(Boolean).join(' · ')),
            u.id !== yo.id && h('button', { clase: 'boton ' + (u.activo ? 'claro' : ''), onclick: async function (ev) {
              ev.target.disabled = true;
              try { await base('PATCH', 'lab_usuarios?id=eq.' + u.id, { activo: !u.activo }); accesos(); }
              catch (e) { var m = fallo(e); if (m) err.textContent = m; ev.target.disabled = false; }
            } }, u.activo ? 'Quitar acceso' : 'Aprobar')));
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
  arrancar();
})();
