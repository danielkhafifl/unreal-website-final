// Pantalla del cliente: restaurantes → menú → carrito → pago
const app = document.getElementById('app');
const barra = document.getElementById('carrito-barra');
const btnCarrito = document.getElementById('ver-carrito');

let catalogo = null;
// carrito = { restauranteId, lineas: { [productoId]: cantidad } }
let carrito = JSON.parse(localStorage.getItem('carrito') || 'null') || { restauranteId: null, lineas: {} };

const guardarCarrito = () => localStorage.setItem('carrito', JSON.stringify(carrito));
const restaurante = (id) => catalogo.restaurantes.find((r) => r.id === id);
const productosDe = (r) => new Map(r.categorias.flatMap((c) => c.productos).map((p) => [p.id, p]));

function lineasCarrito() {
  const r = carrito.restauranteId && restaurante(carrito.restauranteId);
  if (!r) return [];
  const productos = productosDe(r);
  return Object.entries(carrito.lineas)
    .filter(([id, n]) => n > 0 && productos.get(id)?.disponible)
    .map(([id, cantidad]) => ({ producto: productos.get(id), cantidad }));
}
const totalCarrito = () => lineasCarrito().reduce((s, l) => s + l.producto.precio * l.cantidad, 0);
const unidadesCarrito = () => lineasCarrito().reduce((s, l) => s + l.cantidad, 0);

function cambiarCantidad(restId, prodId, delta) {
  if (carrito.restauranteId && carrito.restauranteId !== restId && unidadesCarrito() > 0) {
    const otro = restaurante(carrito.restauranteId);
    if (!confirm(`Tu carrito tiene productos de ${otro.nombre}. Cada pedido es de un solo restaurante. ¿Vaciarlo y empezar uno nuevo?`)) return;
    carrito = { restauranteId: restId, lineas: {} };
  }
  carrito.restauranteId = restId;
  carrito.lineas[prodId] = Math.max(0, Math.min(50, (carrito.lineas[prodId] || 0) + delta));
  if (!carrito.lineas[prodId]) delete carrito.lineas[prodId];
  guardarCarrito();
  render();
}

function actualizarBarra(mostrar) {
  const n = unidadesCarrito();
  barra.hidden = !mostrar || n === 0;
  btnCarrito.textContent = `Ver pedido · ${n} ${n === 1 ? 'producto' : 'productos'} · ${dinero(totalCarrito())}`;
}

function enlaceUltimoPedido() {
  const ultimo = JSON.parse(localStorage.getItem('ultimoPedido') || 'null');
  const a = document.getElementById('mi-pedido');
  if (ultimo) {
    a.href = `/pedido.html?id=${ultimo.id}&t=${ultimo.t}`;
    a.hidden = false;
  }
}

// ---------- Vistas ----------
function vistaInicio() {
  app.innerHTML = `
    <h1>¿Qué se te antoja?</h1>
    <p class="suave">Pide y paga desde tu celular. Te avisamos aquí cuando tu pedido esté listo.</p>
    <div class="lista-rest">
      ${catalogo.restaurantes
        .map(
          (r) => `
        <a class="tarjeta rest ${r.abierto ? '' : 'cerrado'}" href="#/r/${esc(r.id)}">
          <div class="emoji">${esc(r.emoji || '🍽️')}</div>
          <h3>${esc(r.nombre)}</h3>
          <div class="suave">${r.abierto ? esc(r.descripcion) : 'Cerrado por ahora'}</div>
        </a>`
        )
        .join('')}
    </div>`;
  actualizarBarra(true);
}

function vistaMenu(r) {
  const cant = (id) => (carrito.restauranteId === r.id ? carrito.lineas[id] || 0 : 0);
  app.innerHTML = `
    <a class="volver" href="#/">← Restaurantes</a>
    <h1>${esc(r.emoji || '')} ${esc(r.nombre)}</h1>
    <p class="suave">${esc(r.descripcion)}</p>
    ${r.categorias
      .map(
        (c) => `
      <h2>${esc(c.nombre)}</h2>
      <div class="tarjeta">
        ${c.productos
          .map(
            (p) => `
          <div class="producto ${p.disponible ? '' : 'agotado'}">
            <div>
              <h4>${esc(p.nombre)}</h4>
              ${p.descripcion ? `<div class="suave">${esc(p.descripcion)}</div>` : ''}
              <div class="precio">${p.disponible ? dinero(p.precio) : 'Agotado'}</div>
            </div>
            ${
              p.disponible && r.abierto
                ? `<div class="cantidad">
                    ${cant(p.id) ? `<button class="btn btn-redondo" data-menos="${esc(p.id)}" aria-label="Quitar uno">−</button><span>${cant(p.id)}</span>` : ''}
                    <button class="btn btn-redondo ${cant(p.id) ? '' : 'btn-primario'}" data-mas="${esc(p.id)}" aria-label="Agregar uno">+</button>
                  </div>`
                : ''
            }
          </div>`
          )
          .join('')}
      </div>`
      )
      .join('')}`;
  app.querySelectorAll('[data-mas]').forEach((b) => (b.onclick = () => cambiarCantidad(r.id, b.dataset.mas, 1)));
  app.querySelectorAll('[data-menos]').forEach((b) => (b.onclick = () => cambiarCantidad(r.id, b.dataset.menos, -1)));
  actualizarBarra(true);
}

function vistaCarrito() {
  const lineas = lineasCarrito();
  const r = carrito.restauranteId && restaurante(carrito.restauranteId);
  if (!r || lineas.length === 0) {
    app.innerHTML = `<a class="volver" href="#/">← Restaurantes</a><h1>Tu pedido está vacío</h1>`;
    return actualizarBarra(false);
  }
  const cliente = JSON.parse(localStorage.getItem('cliente') || '{}');
  app.innerHTML = `
    <a class="volver" href="#/r/${esc(r.id)}">← Seguir pidiendo en ${esc(r.nombre)}</a>
    <h1>Tu pedido</h1>
    <div class="tarjeta">
      ${lineas
        .map(
          (l) => `
        <div class="producto">
          <div><h4>${esc(l.producto.nombre)}</h4><div class="suave">${dinero(l.producto.precio)} c/u</div></div>
          <div class="cantidad">
            <button class="btn btn-redondo" data-menos="${esc(l.producto.id)}" aria-label="Quitar uno">−</button>
            <span>${l.cantidad}</span>
            <button class="btn btn-redondo" data-mas="${esc(l.producto.id)}" aria-label="Agregar uno">+</button>
          </div>
        </div>`
        )
        .join('')}
      <div class="fila total"><span>Total</span><span>${dinero(totalCarrito())}</span></div>
    </div>
    <form id="form-pedido" class="tarjeta" style="margin-top:16px">
      <label for="nombre">Nombre</label>
      <input id="nombre" name="nombre" required maxlength="60" autocomplete="name" value="${esc(cliente.nombre)}">
      <label for="telefono">Teléfono (para avisarte)</label>
      <input id="telefono" name="telefono" required type="tel" maxlength="25" autocomplete="tel" value="${esc(cliente.telefono)}">
      <label for="ubicacion">${esc(catalogo.club.etiquetaUbicacion || 'Mesa o ubicación')}</label>
      <input id="ubicacion" name="ubicacion" required maxlength="60" value="${esc(cliente.ubicacion)}">
      <label for="nota">Nota para la cocina (opcional)</label>
      <textarea id="nota" name="nota" maxlength="200" placeholder="Sin cebolla, término medio, alergias…"></textarea>
      <div id="error" class="error" role="alert"></div>
      <button class="btn btn-primario btn-bloque" style="margin-top:16px" id="pagar">Pagar ${dinero(totalCarrito())}</button>
    </form>`;
  app.querySelectorAll('[data-mas]').forEach((b) => (b.onclick = () => cambiarCantidad(r.id, b.dataset.mas, 1)));
  app.querySelectorAll('[data-menos]').forEach((b) => (b.onclick = () => cambiarCantidad(r.id, b.dataset.menos, -1)));
  document.getElementById('form-pedido').onsubmit = enviarPedido;
  actualizarBarra(false);
}

async function enviarPedido(e) {
  e.preventDefault();
  const f = e.target;
  const btn = document.getElementById('pagar');
  const error = document.getElementById('error');
  const cliente = { nombre: f.nombre.value, telefono: f.telefono.value, ubicacion: f.ubicacion.value };
  localStorage.setItem('cliente', JSON.stringify(cliente));
  btn.disabled = true;
  btn.textContent = 'Procesando…';
  error.textContent = '';
  try {
    const r = await api('/api/pedidos', {
      method: 'POST',
      body: {
        restauranteId: carrito.restauranteId,
        items: lineasCarrito().map((l) => ({ id: l.producto.id, cantidad: l.cantidad })),
        cliente,
        nota: f.nota.value,
      },
    });
    localStorage.setItem('ultimoPedido', JSON.stringify({ id: r.id, t: r.token }));
    carrito = { restauranteId: null, lineas: {} };
    guardarCarrito();
    location.href = r.urlPago;
  } catch (err) {
    error.textContent = err.message;
    btn.disabled = false;
    btn.textContent = `Pagar ${dinero(totalCarrito())}`;
  }
}

function render() {
  const ruta = location.hash.replace(/^#/, '') || '/';
  let m;
  if ((m = ruta.match(/^\/r\/([\w-]+)$/)) && restaurante(m[1])) vistaMenu(restaurante(m[1]));
  else if (ruta === '/carrito') vistaCarrito();
  else vistaInicio();
}

btnCarrito.onclick = () => (location.hash = '#/carrito');
window.addEventListener('hashchange', () => {
  render();
  window.scrollTo(0, 0);
});

(async () => {
  try {
    catalogo = await api('/api/restaurantes');
    document.getElementById('marca').textContent = catalogo.club.nombre;
    document.title = `Pedidos · ${catalogo.club.nombre}`;
    enlaceUltimoPedido();
    render();
  } catch (err) {
    app.innerHTML = `<p class="error">No se pudo cargar el menú: ${esc(err.message)}</p>`;
  }
})();
