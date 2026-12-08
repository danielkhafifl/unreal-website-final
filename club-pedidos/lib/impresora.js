'use strict';
// Impresión directa a una impresora térmica de red (ESC/POS, puerto 9100).
// Se activa poniendo en data/restaurantes.json, en el restaurante:
//   "impresora": { "ip": "192.168.1.50", "puerto": 9100, "columnas": 42 }
// El servidor debe estar en la misma red que la impresora.
// Si no hay impresora de red, la pantalla de cocina imprime desde el navegador.

const net = require('node:net');

const ESC = '\x1b';
const GS = '\x1d';

// Las impresoras térmicas no siempre traen tildes; se quitan para que se lea bien.
const limpiar = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\x20-\x7E\n]/g, '?');

function partir(textoLinea, ancho) {
  const lineas = [];
  let actual = '';
  for (const palabra of textoLinea.split(/\s+/)) {
    if ((actual + ' ' + palabra).trim().length > ancho) {
      if (actual) lineas.push(actual);
      actual = palabra.slice(0, ancho);
    } else actual = (actual + ' ' + palabra).trim();
  }
  if (actual) lineas.push(actual);
  return lineas;
}

const dinero = (c) => '$' + (c / 100).toFixed(2);

function armarTicket(restaurante, p, ancho) {
  const raya = '-'.repeat(ancho);
  const hora = new Date(p.pagadoEn || Date.now()).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' });
  let t = ESC + '@';
  t += ESC + 'a\x01' + GS + '!\x11' + limpiar(restaurante.nombre) + '\n';
  t += 'PEDIDO #' + p.numero + '\n' + GS + '!\x00';
  t += 'PAGADO - ' + hora + '\n';
  t += ESC + 'a\x00' + raya + '\n';
  t += GS + '!\x01' + limpiar('Cliente: ' + p.cliente.nombre) + '\n';
  t += limpiar('Ubicacion: ' + p.ubicacion) + '\n' + GS + '!\x00';
  t += limpiar('Tel: ' + p.cliente.telefono) + '\n' + raya + '\n';
  for (const it of p.items) {
    t += GS + '!\x01';
    for (const l of partir(limpiar(`${it.cantidad} x ${it.nombre}`), ancho)) t += l + '\n';
    t += GS + '!\x00';
    if (it.nota) for (const l of partir(limpiar('  > ' + it.nota), ancho)) t += l + '\n';
  }
  if (p.nota) t += raya + '\n' + partir(limpiar('NOTA: ' + p.nota), ancho).join('\n') + '\n';
  t += raya + '\n' + ESC + 'a\x02' + 'TOTAL ' + dinero(p.total) + '\n';
  t += '\n\n\n' + GS + 'V\x41\x03';
  return Buffer.from(t, 'latin1');
}

function imprimir(restaurante, pedido) {
  const { ip, puerto = 9100, columnas = 42 } = restaurante.impresora;
  const datos = armarTicket(restaurante, pedido, columnas);
  return new Promise((resolve, reject) => {
    const s = net.createConnection({ host: ip, port: puerto });
    s.setTimeout(5000, () => s.destroy(new Error('La impresora no respondió')));
    s.on('error', reject);
    s.on('connect', () => s.end(datos));
    s.on('close', (huboError) => !huboError && resolve());
  });
}

module.exports = { imprimir, armarTicket };
