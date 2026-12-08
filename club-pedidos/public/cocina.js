// Pantalla de cocina: recibe pedidos pagados en vivo, imprime el ticket y avisa al cliente.
const restId = new URLSearchParams(location.search).get('r');
const claveRest = `pin:${restId}`;
const pedidos = new Map();
let pin = localStorage.getItem(claveRest) || '';
let impresoraRed = false;
let fuente = null;

const $ = (id) => document.getElementById(id);
const autoImprimir = $('auto-imprimir');

async function apiCocina(ruta, opciones = {}) {
  return api(`/api/cocina/${encodeURIComponent(restId)}${ruta}`, { ...opciones, headers: { 'X-Pin': pin } });
}

// ---------- Inicio y acceso ----------
async function iniciar() {
  if (!restId) return elegirRestaurante();
  if (!pin) return pedirPin();
  try {
    const datos = await apiCocina('/pedidos');
    $('titulo').textContent = `${datos.restaurante.emoji || ''} ${datos.restaurante.nombre} · Cocina`;
    document.title = `Cocina · ${datos.restaurante.nombre}`;
    impresoraRed = datos.impresoraRed;
    const pref = localStorage.getItem(`auto:${restId}`);
    autoImprimir.checked = impresoraRed ? false : pref !== '0';
    autoImprimir.disabled = impresoraRed;
    if (impresoraRed) autoImprimir.parentElement.title = 'Este restaurante imprime directo en la impresora de red';
    $('login').hidden = true;
    $('tablero').hidden = false;
    pedidos.clear();
    datos.pedidos.forEach((p) => pedidos.set(p.id, p));
    render();
    imprimirPendientes();
    conectar();
  } catch (err) {
    if (err.status === 401) {
      localStorage.removeItem(claveRest);
      pin = '';
      pedirPin('PIN incorrecto');
    } else pedirPin(err.message);
  }
}

async function elegirRestaurante() {
  const cat = await api('/api/restaurantes');
  $('login').hidden = false;
  $('form-login').innerHTML = `<h1>¿Qué cocina es esta?</h1>${cat.restaurantes
    .map((r) => `<a class="btn btn-bloque" style="margin-top:10px;color:#fff;background:#2f343d;border-color:#444a55;text-decoration:none;text-align:center" href="?r=${encodeURIComponent(r.id)}">${esc(r.emoji)} ${esc(r.nombre)}</a>`)
    .join('')}`;
}

function pedirPin(error = '') {
  $('login').hidden = false;
  $('tablero').hidden = true;
  $('login-error').textContent = error;
  $('login-titulo').textContent = `Cocina · ${restId}`;
  $('pin').focus();
}

$('form-login').onsubmit = (e) => {
  e.preventDefault();
  pin = $('pin').value.trim();
  localStorage.setItem(claveRest, pin);
  $('pin').value = '';
  iniciar();
};

autoImprimir.onchange = () => {
  localStorage.setItem(`auto:${restId}`, autoImprimir.checked ? '1' : '0');
  if (autoImprimir.checked) imprimirPendientes();
};

// ---------- Tiempo real ----------
function conectar() {
  if (fuente) fuente.close();
  fuente = new EventSource(`/api/cocina/${encodeURIComponent(restId)}/eventos?pin=${encodeURIComponent(pin)}`);
  let primera = true;
  fuente.onopen = async () => {
    estadoConexion(true);
    // Al reconectar, se vuelve a pedir la lista para no perder pedidos.
    if (!primera) {
      const datos = await apiCocina('/pedidos').catch(() => null);
      if (datos) {
        pedidos.clear();
        datos.pedidos.forEach((p) => pedidos.set(p.id, p));
        render();
        imprimirPendientes();
      }
    }
    primera = false;
  };
  fuente.onerror = () => estadoConexion(false);
  fuente.addEventListener('pedido', (e) => {
    const p = JSON.parse(e.data);
    const esNuevo = !pedidos.has(p.id);
    pedidos.set(p.id, p);
    render();
    if (esNuevo && p.estado === 'pagado') {
      sonar(2);
      if (autoImprimir.checked) reservarEImprimir(p);
    }
  });
}

function estadoConexion(ok) {
  const c = $('conexion');
  c.textContent = ok ? 'En línea' : 'Reconectando…';
  c.className = 'conexion ' + (ok ? 'ok' : 'mal');
}

// ---------- Acciones ----------
async function cambiarEstado(id, estado) {
  try {
    const p = await apiCocina(`/pedidos/${id}/estado`, { method: 'POST', body: { estado } });
    pedidos.set(p.id, p);
    render();
  } catch (err) {
    alert(err.message);
  }
}

// ---------- Impresión ----------
const colaImpresion = [];
let imprimiendo = false;

function imprimirPendientes() {
  if (!autoImprimir.checked) return;
  for (const p of pedidos.values()) if (p.estado === 'pagado' && !p.impreso) reservarEImprimir(p);
}

async function reservarEImprimir(p, forzar = false) {
  try {
    const r = await apiCocina(`/pedidos/${p.id}/imprimir`, { method: 'POST', body: { forzar } });
    pedidos.set(r.pedido.id, r.pedido);
    render();
    if (r.imprimir) {
      colaImpresion.push(r.pedido);
      siguienteImpresion();
    }
  } catch (err) {
    console.error('No se pudo imprimir', err);
  }
}

function siguienteImpresion() {
  if (imprimiendo || !colaImpresion.length) return;
  imprimiendo = true;
  const p = colaImpresion.shift();
  const marco = document.createElement('iframe');
  marco.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0';
  document.body.appendChild(marco);
  const doc = marco.contentDocument;
  doc.open();
  doc.write(htmlTicket(p));
  doc.close();
  const terminar = () => {
    marco.remove();
    imprimiendo = false;
    siguienteImpresion();
  };
  setTimeout(() => {
    marco.contentWindow.focus();
    marco.contentWindow.print(); // con Chrome en modo --kiosk-printing no aparece el diálogo
    setTimeout(terminar, 500);
  }, 150);
}

function htmlTicket(p) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    @page { size: 80mm auto; margin: 0; }
    body { width: 72mm; margin: 0 auto; padding: 4mm 0; font-family: Arial, sans-serif; font-size: 13px; color: #000; }
    h1 { font-size: 18px; text-align: center; margin: 0; }
    .num { font-size: 30px; font-weight: 800; text-align: center; margin: 2px 0; }
    .c { text-align: center; }
    hr { border: 0; border-top: 1px dashed #000; margin: 6px 0; }
    .it { font-size: 16px; font-weight: 700; margin: 4px 0 0; }
    .nt { margin-left: 10px; font-style: italic; }
    .tot { text-align: right; font-weight: 700; font-size: 15px; }
  </style></head><body>
    <h1>${esc(p.restaurante.nombre)}</h1>
    <div class="num">#${p.numero}</div>
    <div class="c">PAGADO · ${hora(p.pagadoEn)}</div><hr>
    <div><b>Cliente:</b> ${esc(p.cliente.nombre)}</div>
    <div><b>Ubicación:</b> ${esc(p.ubicacion)}</div>
    <div><b>Tel:</b> ${esc(p.cliente.telefono)}</div><hr>
    ${p.items.map((i) => `<div class="it">${i.cantidad} × ${esc(i.nombre)}</div>${i.nota ? `<div class="nt">› ${esc(i.nota)}</div>` : ''}`).join('')}
    ${p.nota ? `<hr><div><b>NOTA:</b> ${esc(p.nota)}</div>` : ''}
    <hr><div class="tot">TOTAL ${dinero(p.total)}</div>
  </body></html>`;
}

// ---------- Pintar tablero ----------
const minutos = (iso) => Math.floor((Date.now() - new Date(iso)) / 60000);

function tarjeta(p) {
  const min = minutos(p.pagadoEn);
  const botones = {
    pagado: `<button class="btn" data-imp="${p.id}">🖨️ ${p.impreso ? 'Reimprimir' : 'Imprimir'}</button>
             <button class="btn" data-estado="preparando" data-id="${p.id}">Preparar</button>
             <button class="btn btn-primario" data-estado="listo" data-id="${p.id}">Listo ✓</button>`,
    preparando: `<button class="btn" data-imp="${p.id}">🖨️</button>
                 <button class="btn btn-primario" data-estado="listo" data-id="${p.id}">Listo ✓ (avisar al cliente)</button>`,
    listo: `<button class="btn btn-primario" data-estado="entregado" data-id="${p.id}">Entregado</button>`,
    entregado: '',
  }[p.estado];
  return `
    <article class="orden ${p.estado === 'pagado' && !p.impreso ? 'nueva' : ''} ${min >= 20 && p.estado !== 'entregado' ? 'vieja' : ''}">
      <div class="cab"><span class="num">#${p.numero}</span><span class="meta min">${hora(p.pagadoEn)} · ${min} min</span></div>
      <div class="meta">${esc(p.cliente.nombre)} · <b>${esc(p.ubicacion)}</b> · ${esc(p.cliente.telefono)}</div>
      <ul>${p.items.map((i) => `<li><b>${i.cantidad}×</b> ${esc(i.nombre)}${i.nota ? `<div class="meta">› ${esc(i.nota)}</div>` : ''}</li>`).join('')}</ul>
      ${p.nota ? `<div class="nota">📝 ${esc(p.nota)}</div>` : ''}
      ${botones ? `<div class="acciones">${botones}</div>` : ''}
    </article>`;
}

function render() {
  const grupos = { pagado: [], preparando: [], listo: [], entregado: [] };
  for (const p of pedidos.values()) grupos[p.estado]?.push(p);
  grupos.entregado.sort((a, b) => new Date(b.entregadoEn) - new Date(a.entregadoEn)).splice(10);
  for (const [estado, lista] of Object.entries(grupos)) {
    $('col-' + estado).innerHTML = lista.length ? lista.map(tarjeta).join('') : `<div class="vacio">—</div>`;
    if ($('c-' + estado)) $('c-' + estado).textContent = lista.length ? `(${lista.length})` : '';
  }
  document.querySelectorAll('[data-estado]').forEach((b) => (b.onclick = () => cambiarEstado(b.dataset.id, b.dataset.estado)));
  document.querySelectorAll('[data-imp]').forEach((b) => (b.onclick = () => reservarEImprimir(pedidos.get(Number(b.dataset.imp)), true)));
}

setInterval(render, 30000);
iniciar();
