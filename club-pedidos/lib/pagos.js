'use strict';
// Módulo de pagos.
//
// Hoy funciona en modo "simulado": el cliente ve una página de pago de prueba
// y al tocar "Pagar" el pedido se marca como pagado. NO cobra dinero real.
//
// Para cobrar de verdad hay que conectar una pasarela (por ejemplo PagueloFacil,
// Yappy, Tilopay, BAC/Credomatic, Stripe, según el país y el banco del club):
//   1. crearPago(): pedirle a la pasarela un link/sesión de pago por
//      pedido.total_centavos y devolver { url, referencia }.
//      La URL de regreso debe ser `${urlBase}/pedido.html?id=${pedido.id}&t=${pedido.token}`.
//   2. procesarWebhook(): la pasarela avisa a POST /api/pagos/webhook cuando el
//      cobro se aprueba. Verificar la firma del aviso y devolver
//      { pedidoId, referencia, montoCentavos }. El servidor revisa que el monto
//      coincida y solo entonces manda el pedido a la cocina.
// Nunca se debe marcar un pedido como pagado solo porque el navegador del
// cliente regresó de la pasarela: siempre por el aviso (webhook) verificado.

const PROVEEDOR = (process.env.PAGO_PROVEEDOR || 'simulado').toLowerCase();

async function crearPago(pedido /* , { urlBase, restaurante, club } */) {
  if (PROVEEDOR === 'simulado') {
    return { url: `/pago-simulado.html?id=${pedido.id}&t=${pedido.token}`, referencia: null };
  }
  throw new Error(`La pasarela de pago "${PROVEEDOR}" todavía no está conectada (ver lib/pagos.js)`);
}

async function procesarWebhook(/* req, cuerpoCrudo */) {
  if (PROVEEDOR === 'simulado') return null;
  throw new Error(`Webhook de "${PROVEEDOR}" no implementado (ver lib/pagos.js)`);
}

module.exports = { proveedor: PROVEEDOR, esSimulado: PROVEEDOR === 'simulado', crearPago, procesarWebhook };
