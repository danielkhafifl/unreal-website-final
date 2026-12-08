'use strict';
// Aviso al cliente cuando su pedido está listo.
//
// Siempre: la página del pedido del cliente se actualiza al instante, suena y vibra.
// Opcional: mensaje por SMS o WhatsApp con Twilio si se configuran estas variables:
//   TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN
//   TWILIO_FROM   ej. "+15551234567" (SMS) o "whatsapp:+15551234567" (WhatsApp)
//   CODIGO_PAIS   ej. "+507", se antepone a teléfonos escritos sin "+"
// Nota: WhatsApp exige plantillas aprobadas para mensajes iniciados por el negocio.

async function avisarListo(pedido, restaurante) {
  const { TWILIO_ACCOUNT_SID: sid, TWILIO_AUTH_TOKEN: token, TWILIO_FROM: desde } = process.env;
  if (!sid || !token || !desde) return;

  let para = pedido.cliente_telefono.replace(/[\s()-]/g, '');
  if (!para.startsWith('+')) para = (process.env.CODIGO_PAIS || '') + para;
  if (!para.startsWith('+')) {
    console.warn(`Pedido ${pedido.id}: teléfono sin código de país, no se envía mensaje (configura CODIGO_PAIS)`);
    return;
  }
  if (desde.startsWith('whatsapp:')) para = 'whatsapp:' + para;

  const cuerpo = `${restaurante.nombre}: ¡${pedido.cliente_nombre}, tu pedido #${pedido.numero} está listo!`;
  const resp = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: 'POST',
    headers: {
      Authorization: 'Basic ' + Buffer.from(`${sid}:${token}`).toString('base64'),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({ From: desde, To: para, Body: cuerpo }),
  });
  if (!resp.ok) throw new Error(`Twilio respondió ${resp.status}: ${await resp.text()}`);
}

module.exports = { avisarListo };
