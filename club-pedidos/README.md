# Pedidos del club

Sistema de pedidos en línea para los 5 restaurantes del club.

**Flujo:** el socio abre la página en su celular → elige restaurante → arma su pedido → paga en línea →
el pedido aparece y se **imprime en la cocina de ese restaurante** → el mesero lo saca y al marcarlo
**"Listo"** al cliente le suena, vibra y le aparece "¡Tu pedido está listo!" en el celular
(y opcionalmente le llega un SMS/WhatsApp) → el mesero lo marca **"Entregado"**.

## Cómo correrlo

Requiere Node.js 22.13 o superior. No hay que instalar paquetes.

```bash
cd club-pedidos
npm start          # o: node server.js
```

| Pantalla | Dirección |
|---|---|
| Menú para los socios | `http://localhost:3000/` |
| Cocina de cada restaurante | `http://localhost:3000/cocina?r=parrilla` (o `sushi`, `pizzeria`, `cafeteria`, `bar-piscina`) |

PINs de prueba de las cocinas: `1111`, `2222`, `3333`, `4444`, `5555`. **Cámbialos antes de usarlo en serio.**

## Editar restaurantes y menús

Todo está en `data/restaurantes.json`: nombres, PIN, categorías, productos y precios (en dólares).

- Para marcar un producto agotado: `"disponible": false`.
- Para cerrar un restaurante: `"abierto": false`.
- Cada producto necesita un `id` único. Reinicia el servidor después de editar.
- El PIN también puede ir en una variable de entorno, p. ej. `PIN_PARRILLA=8421`, `PIN_BAR_PISCINA=5530`.

## Impresión en cocina

Hay dos formas; se puede elegir por restaurante:

1. **Desde la pantalla de cocina (por defecto).** Una tablet o PC en la cocina con la pantalla abierta y
   una impresora térmica de 80 mm como impresora predeterminada. Para que imprima sin preguntar, abre
   Chrome así:
   `chrome --kiosk --kiosk-printing "https://tu-dominio/cocina?r=parrilla"`
   Si hay dos pantallas abiertas del mismo restaurante, el ticket solo sale una vez.
   Si la pantalla estuvo apagada, al abrirla imprime los pedidos pagados que faltaban.
2. **Impresora de red (sin pantalla).** Si la impresora térmica tiene puerto de red (ESC/POS, puerto 9100)
   y el servidor está en la misma red del club, pon en el restaurante:
   `"impresora": { "ip": "192.168.1.50", "puerto": 9100 }`.

## Pagos

Ahora mismo el pago está en **modo de prueba** (no cobra dinero). Para cobrar de verdad hay que conectar
la pasarela del banco del club en `lib/pagos.js` (allí están los pasos). Lo importante ya está resuelto:

- El precio se calcula en el servidor; el cliente no puede cambiarlo.
- El pedido **solo llega a la cocina cuando la pasarela confirma el pago** (webhook), y se verifica el monto.

## Aviso al cliente

- Siempre: la página del pedido se actualiza sola, suena, vibra y puede mostrar una notificación.
- Opcional, SMS o WhatsApp con Twilio: define `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`,
  `TWILIO_FROM` (`+1555…` o `whatsapp:+1555…`) y `CODIGO_PAIS` (p. ej. `+507`).

## Variables de entorno

| Variable | Para qué |
|---|---|
| `PORT` | Puerto (por defecto 3000) |
| `URL_PUBLICA` | Dirección pública, p. ej. `https://pedidos.club.com` (para la pasarela) |
| `PAGO_PROVEEDOR` | `simulado` (por defecto) o el nombre de la pasarela conectada |
| `DB_PATH` | Dónde guardar la base de datos (por defecto `data/pedidos.db`) |
| `PIN_<RESTAURANTE>` | PIN de cada cocina |

## Para producción

- Servirlo con HTTPS (necesario para pagos y notificaciones).
- Debe correr en un servidor que se mantenga encendido (VPS, servidor del club, Render, Railway, etc.),
  con un disco donde guardar `data/pedidos.db`. Las pantallas en vivo necesitan conexión abierta, así que
  no sirve un hosting solo de páginas estáticas.
- Respaldar `data/pedidos.db`.
