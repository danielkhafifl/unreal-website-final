'use strict';
// Servidor de pedidos del club.
// Sin dependencias externas: usa node:http y node:sqlite (Node 22.13 o superior).

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const pagos = require('./lib/pagos');
const impresora = require('./lib/impresora');
const notificaciones = require('./lib/notificaciones');

const PORT = Number(process.env.PORT) || 3000;
const RAIZ = __dirname;
const PUBLICO = path.join(RAIZ, 'public');
const config = JSON.parse(fs.readFileSync(path.join(RAIZ, 'data', 'restaurantes.json'), 'utf8'));

// ---------- Catálogo ----------
const restaurantes = new Map();
for (const r of config.restaurantes) {
  const productos = new Map();
  for (const c of r.categorias) {
    for (const p of c.productos) {
      if (productos.has(p.id)) throw new Error(`Producto repetido "${p.id}" en ${r.id}`);
      productos.set(p.id, { ...p, centavos: Math.round(p.precio * 100) });
    }
  }
  // El PIN puede venir de una variable de entorno, p. ej. PIN_BAR_PISCINA=1234
  const pinEnv = process.env['PIN_' + r.id.toUpperCase().replace(/[^A-Z0-9]/g, '_')];
  restaurantes.set(r.id, { ...r, pin: String(pinEnv || r.pin), productos });
}

function catalogoPublico() {
  return {
    club: config.club,
    restaurantes: config.restaurantes.map((r) => ({
      id: r.id,
      nombre: r.nombre,
      descripcion: r.descripcion,
      emoji: r.emoji,
      abierto: r.abierto !== false,
      categorias: r.categorias.map((c) => ({
        nombre: c.nombre,
        productos: c.productos.map((p) => ({
          id: p.id,
          nombre: p.nombre,
          descripcion: p.descripcion || '',
          precio: Math.round(p.precio * 100),
          disponible: p.disponible !== false,
        })),
      })),
    })),
  };
}

// ---------- Base de datos ----------
const db = new DatabaseSync(process.env.DB_PATH || path.join(RAIZ, 'data', 'pedidos.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS pedidos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    token TEXT NOT NULL,
    restaurante_id TEXT NOT NULL,
    numero INTEGER,
    dia TEXT,
    cliente_nombre TEXT NOT NULL,
    cliente_telefono TEXT NOT NULL,
    ubicacion TEXT NOT NULL,
    nota TEXT,
    items_json TEXT NOT NULL,
    total_centavos INTEGER NOT NULL,
    estado TEXT NOT NULL,
    pago_ref TEXT,
    impreso INTEGER NOT NULL DEFAULT 0,
    creado_en TEXT NOT NULL,
    pagado_en TEXT,
    preparando_en TEXT,
    listo_en TEXT,
    entregado_en TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_pedidos_rest_estado ON pedidos (restaurante_id, estado);
`);

const ahora = () => new Date().toISOString();
const diaLocal = () => new Date().toLocaleDateString('en-CA', { timeZone: config.club.zonaHoraria || undefined });
const obtener = (id) => db.prepare('SELECT * FROM pedidos WHERE id = ?').get(Number(id));

function vistaCliente(p) {
  const r = restaurantes.get(p.restaurante_id);
  return {
    id: p.id,
    numero: p.numero,
    restaurante: { id: r.id, nombre: r.nombre, emoji: r.emoji },
    cliente: { nombre: p.cliente_nombre },
    ubicacion: p.ubicacion,
    nota: p.nota || '',
    items: JSON.parse(p.items_json),
    total: p.total_centavos,
    estado: p.estado,
    creadoEn: p.creado_en,
    pagadoEn: p.pagado_en,
    preparandoEn: p.preparando_en,
    listoEn: p.listo_en,
    entregadoEn: p.entregado_en,
  };
}

function vistaCocina(p) {
  return { ...vistaCliente(p), cliente: { nombre: p.cliente_nombre, telefono: p.cliente_telefono }, impreso: !!p.impreso };
}

// ---------- Eventos en vivo (Server-Sent Events) ----------
const canales = new Map();

function suscribir(canal, req, res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write('retry: 3000\n\n');
  if (!canales.has(canal)) canales.set(canal, new Set());
  canales.get(canal).add(res);
  req.on('close', () => {
    const s = canales.get(canal);
    if (!s) return;
    s.delete(res);
    if (!s.size) canales.delete(canal);
  });
}

function emitir(canal, evento, datos) {
  const s = canales.get(canal);
  if (!s) return;
  const msg = `event: ${evento}\ndata: ${JSON.stringify(datos)}\n\n`;
  for (const res of s) res.write(msg);
}

setInterval(() => {
  for (const s of canales.values()) for (const res of s) res.write(': ping\n\n');
}, 25000).unref();

function publicar(p) {
  emitir(`pedido:${p.id}`, 'estado', vistaCliente(p));
  if (p.estado !== 'pendiente_pago') emitir(`cocina:${p.restaurante_id}`, 'pedido', vistaCocina(p));
}

// ---------- Lógica de pedidos ----------
class ErrorHttp extends Error {
  constructor(status, mensaje) {
    super(mensaje);
    this.status = status;
  }
}

const texto = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

async function crearPedido(req, res) {
  const b = await leerJSON(req);
  const rest = restaurantes.get(b.restauranteId);
  if (!rest) throw new ErrorHttp(400, 'Restaurante no válido');
  if (rest.abierto === false) throw new ErrorHttp(400, `${rest.nombre} no está recibiendo pedidos en este momento`);
  if (!Array.isArray(b.items) || b.items.length === 0 || b.items.length > 50) throw new ErrorHttp(400, 'El pedido está vacío');

  const items = [];
  let total = 0;
  for (const it of b.items) {
    const prod = rest.productos.get(it && it.id);
    const cantidad = Number(it && it.cantidad);
    if (!prod) throw new ErrorHttp(400, 'Hay un producto que ya no está en el menú');
    if (prod.disponible === false) throw new ErrorHttp(400, `${prod.nombre} está agotado`);
    if (!Number.isInteger(cantidad) || cantidad < 1 || cantidad > 50) throw new ErrorHttp(400, 'Cantidad no válida');
    const subtotal = prod.centavos * cantidad;
    total += subtotal;
    items.push({ id: prod.id, nombre: prod.nombre, cantidad, precio: prod.centavos, subtotal, nota: texto(it.nota, 140) });
  }

  const c = b.cliente || {};
  const nombre = texto(c.nombre, 60);
  const telefono = texto(c.telefono, 25);
  const ubicacion = texto(c.ubicacion, 60);
  if (!nombre) throw new ErrorHttp(400, 'Escribe tu nombre');
  if (!/^\+?[\d\s()-]{7,20}$/.test(telefono)) throw new ErrorHttp(400, 'Escribe un teléfono válido');
  if (!ubicacion) throw new ErrorHttp(400, 'Indica tu mesa o ubicación');

  const token = crypto.randomBytes(16).toString('hex');
  const r = db
    .prepare(
      `INSERT INTO pedidos (token, restaurante_id, cliente_nombre, cliente_telefono, ubicacion, nota, items_json, total_centavos, estado, creado_en)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pendiente_pago', ?)`
    )
    .run(token, rest.id, nombre, telefono, ubicacion, texto(b.nota, 200), JSON.stringify(items), total, ahora());

  const pedido = obtener(r.lastInsertRowid);
  const pago = await pagos.crearPago(pedido, { urlBase: urlBase(req), restaurante: rest, club: config.club });
  if (pago.referencia) db.prepare('UPDATE pedidos SET pago_ref = ? WHERE id = ?').run(pago.referencia, pedido.id);

  enviarJSON(res, 201, { id: pedido.id, token, urlPago: pago.url });
}

// Se llama SOLO cuando el proveedor de pago confirma el cobro.
// Es idempotente: si el aviso de pago llega dos veces, no se duplica nada.
function marcarPagado(id, { referencia = null, montoCentavos = null } = {}) {
  const p = obtener(id);
  if (!p) throw new ErrorHttp(404, 'Pedido no encontrado');
  if (p.estado !== 'pendiente_pago') return p;
  if (montoCentavos !== null && montoCentavos !== p.total_centavos) {
    console.error(`Pago del pedido ${id} por ${montoCentavos} no coincide con el total ${p.total_centavos}`);
    throw new ErrorHttp(400, 'El monto pagado no coincide');
  }
  const dia = diaLocal();
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM pedidos WHERE restaurante_id = ? AND dia = ?').get(p.restaurante_id, dia);
  db.prepare(
    `UPDATE pedidos SET estado = 'pagado', numero = ?, dia = ?, pago_ref = COALESCE(?, pago_ref), pagado_en = ?
     WHERE id = ? AND estado = 'pendiente_pago'`
  ).run(n + 1, dia, referencia, ahora(), p.id);

  const act = obtener(p.id);
  publicar(act);

  // Impresora de red (opcional): imprime directo desde el servidor.
  const rest = restaurantes.get(act.restaurante_id);
  if (rest.impresora && rest.impresora.ip) {
    impresora
      .imprimir(rest, vistaCocina(act))
      .then(() => {
        db.prepare('UPDATE pedidos SET impreso = 1 WHERE id = ?').run(act.id);
        publicar(obtener(act.id));
      })
      .catch((e) => console.error(`No se pudo imprimir el pedido ${act.id} en ${rest.id}:`, e.message));
  }
  return act;
}

const TRANSICIONES = {
  preparando: { desde: ['pagado'], columna: 'preparando_en' },
  listo: { desde: ['pagado', 'preparando'], columna: 'listo_en' },
  entregado: { desde: ['listo'], columna: 'entregado_en' },
};

function cambiarEstado(rest, id, estado) {
  const t = TRANSICIONES[estado];
  if (!t) throw new ErrorHttp(400, 'Estado no válido');
  const p = obtener(id);
  if (!p || p.restaurante_id !== rest.id) throw new ErrorHttp(404, 'Pedido no encontrado');
  if (p.estado === estado) return p;
  if (!t.desde.includes(p.estado)) throw new ErrorHttp(409, `No se puede pasar de "${p.estado}" a "${estado}"`);
  db.prepare(`UPDATE pedidos SET estado = ?, ${t.columna} = ? WHERE id = ?`).run(estado, ahora(), p.id);
  const act = obtener(p.id);
  publicar(act);
  if (estado === 'listo') {
    notificaciones.avisarListo(act, rest).catch((e) => console.error('Aviso al cliente falló:', e.message));
  }
  return act;
}

function pedidosActivos(restId) {
  return db
    .prepare(
      `SELECT * FROM pedidos WHERE restaurante_id = ?
       AND (estado IN ('pagado', 'preparando', 'listo') OR (estado = 'entregado' AND entregado_en > ?))
       ORDER BY pagado_en`
    )
    .all(restId, new Date(Date.now() - 2 * 3600 * 1000).toISOString())
    .map(vistaCocina);
}

function pedidoConToken(id, token) {
  const p = obtener(id);
  if (!p || typeof token !== 'string' || !igualSeguro(p.token, token)) throw new ErrorHttp(404, 'Pedido no encontrado');
  return p;
}

// ---------- Acceso de cocina ----------
const intentosFallidos = new Map();

function autorizarCocina(req, restId, pin) {
  const ip = req.socket.remoteAddress || '';
  const reg = intentosFallidos.get(ip);
  if (reg && reg.n >= 10 && Date.now() - reg.desde < 15 * 60 * 1000) throw new ErrorHttp(429, 'Demasiados intentos. Espera 15 minutos.');
  const rest = restaurantes.get(restId);
  if (!rest) throw new ErrorHttp(404, 'Restaurante no encontrado');
  if (typeof pin !== 'string' || !igualSeguro(rest.pin, pin)) {
    const r = reg && Date.now() - reg.desde < 15 * 60 * 1000 ? reg : { n: 0, desde: Date.now() };
    r.n += 1;
    intentosFallidos.set(ip, r);
    throw new ErrorHttp(401, 'PIN incorrecto');
  }
  intentosFallidos.delete(ip);
  return rest;
}

function igualSeguro(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

// ---------- HTTP ----------
function urlBase(req) {
  if (process.env.URL_PUBLICA) return process.env.URL_PUBLICA.replace(/\/$/, '');
  const proto = req.headers['x-forwarded-proto'] || 'http';
  return `${proto}://${req.headers.host}`;
}

function enviarJSON(res, status, datos) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(datos));
}

function leerCuerpo(req, limite = 64 * 1024) {
  return new Promise((resolve, reject) => {
    const partes = [];
    let tam = 0;
    req.on('data', (c) => {
      tam += c.length;
      if (tam > limite) {
        reject(new ErrorHttp(413, 'Solicitud demasiado grande'));
        req.destroy();
      } else partes.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(partes)));
    req.on('error', reject);
  });
}

async function leerJSON(req) {
  const cuerpo = await leerCuerpo(req);
  try {
    return JSON.parse(cuerpo.toString('utf8') || '{}');
  } catch {
    throw new ErrorHttp(400, 'JSON no válido');
  }
}

const TIPOS = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};
const ALIAS = { '/': '/index.html', '/cocina': '/cocina.html', '/pedido': '/pedido.html' };

function servirEstatico(ruta, res) {
  const archivo = path.normalize(path.join(PUBLICO, ALIAS[ruta] || ruta));
  if (!archivo.startsWith(PUBLICO + path.sep)) throw new ErrorHttp(404, 'No encontrado');
  fs.stat(archivo, (err, st) => {
    if (err || !st.isFile()) return enviarJSON(res, 404, { error: 'No encontrado' });
    res.writeHead(200, { 'Content-Type': TIPOS[path.extname(archivo)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    fs.createReadStream(archivo).pipe(res);
  });
}

async function manejar(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const ruta = url.pathname;
  const metodo = req.method;
  let m;

  // Cliente
  if (ruta === '/api/restaurantes' && metodo === 'GET') return enviarJSON(res, 200, catalogoPublico());
  if (ruta === '/api/pedidos' && metodo === 'POST') return crearPedido(req, res);
  if ((m = ruta.match(/^\/api\/pedidos\/(\d+)$/)) && metodo === 'GET') {
    return enviarJSON(res, 200, vistaCliente(pedidoConToken(m[1], url.searchParams.get('t'))));
  }
  if ((m = ruta.match(/^\/api\/pedidos\/(\d+)\/eventos$/)) && metodo === 'GET') {
    const p = pedidoConToken(m[1], url.searchParams.get('t'));
    suscribir(`pedido:${p.id}`, req, res);
    return res.write(`event: estado\ndata: ${JSON.stringify(vistaCliente(p))}\n\n`);
  }

  // Pagos
  if (ruta === '/api/pagos/simulado/confirmar' && metodo === 'POST') {
    if (!pagos.esSimulado) throw new ErrorHttp(404, 'No encontrado');
    const b = await leerJSON(req);
    const p = pedidoConToken(b.id, b.t);
    return enviarJSON(res, 200, vistaCliente(marcarPagado(p.id, { referencia: 'SIMULADO-' + p.id })));
  }
  if (ruta === '/api/pagos/webhook' && metodo === 'POST') {
    const cuerpo = await leerCuerpo(req);
    const r = await pagos.procesarWebhook(req, cuerpo);
    if (r && r.pedidoId) marcarPagado(r.pedidoId, r);
    return enviarJSON(res, 200, { ok: true });
  }

  // Cocina
  if ((m = ruta.match(/^\/api\/cocina\/([\w-]+)\/(pedidos|eventos)$/)) && metodo === 'GET') {
    const rest = autorizarCocina(req, m[1], url.searchParams.get('pin') || req.headers['x-pin']);
    if (m[2] === 'eventos') return suscribir(`cocina:${rest.id}`, req, res);
    return enviarJSON(res, 200, {
      restaurante: { id: rest.id, nombre: rest.nombre, emoji: rest.emoji },
      impresoraRed: !!(rest.impresora && rest.impresora.ip),
      pedidos: pedidosActivos(rest.id),
    });
  }
  if ((m = ruta.match(/^\/api\/cocina\/([\w-]+)\/pedidos\/(\d+)\/(estado|imprimir)$/)) && metodo === 'POST') {
    const rest = autorizarCocina(req, m[1], req.headers['x-pin']);
    const b = await leerJSON(req);
    if (m[3] === 'estado') return enviarJSON(res, 200, vistaCocina(cambiarEstado(rest, m[2], b.estado)));
    // "imprimir": reserva la impresión para que, si hay dos pantallas abiertas, solo una imprima.
    const p = obtener(m[2]);
    if (!p || p.restaurante_id !== rest.id) throw new ErrorHttp(404, 'Pedido no encontrado');
    let imprimir = true;
    if (!b.forzar) imprimir = db.prepare('UPDATE pedidos SET impreso = 1 WHERE id = ? AND impreso = 0').run(p.id).changes === 1;
    else db.prepare('UPDATE pedidos SET impreso = 1 WHERE id = ?').run(p.id);
    return enviarJSON(res, 200, { imprimir, pedido: vistaCocina(obtener(p.id)) });
  }

  if (ruta.startsWith('/api/')) throw new ErrorHttp(404, 'No encontrado');
  if (metodo === 'GET' || metodo === 'HEAD') return servirEstatico(ruta, res);
  throw new ErrorHttp(405, 'Método no permitido');
}

const servidor = http.createServer((req, res) => {
  manejar(req, res).catch((e) => {
    if (!e.status) console.error(e);
    if (res.headersSent) return res.end();
    enviarJSON(res, e.status || 500, { error: e.status ? e.message : 'Error interno' });
  });
});

servidor.listen(PORT, () => {
  console.log(`Pedidos del club en http://localhost:${PORT}`);
  console.log(`Pago: ${pagos.proveedor}${pagos.esSimulado ? ' (modo de prueba, no cobra dinero real)' : ''}`);
  for (const r of restaurantes.values()) console.log(`  Cocina ${r.nombre}: http://localhost:${PORT}/cocina?r=${r.id}`);
});
