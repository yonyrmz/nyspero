# Pagos online (seña con Mercado Pago)

Los clientes pueden pagar al reservar con [Mercado Pago Argentina](https://www.mercadopago.com.ar/developers).
El dinero va directo del cliente a la cuenta propia del comercio: Nyspero solo inicia el cobro
y lee cómo terminó. Nunca retiene fondos y los datos de tarjeta se ingresan en la página de
Mercado Pago. Los importes se expresan en pesos argentinos (ARS).

La documentación de Mercado Pago lista Checkout Pro en Argentina, Brasil, Chile, Colombia,
México, Perú y Uruguay; Nyspero está orientado a cuentas de **Mercado Pago Argentina** en ARS.

## Conectar un comercio

Cada comercio conecta su propia cuenta, así que necesita su propio Access Token:

1. En [Mercado Pago Developers](https://www.mercadopago.com/developers), creá una aplicación
   con la cuenta del comercio.
2. Abrí **Credenciales de producción** y activalas: rubro del comercio, sitio web y términos.
3. Copiá el **Access Token**. La Public Key y el Client Secret no hacen falta.
4. En Nyspero, pegalo en **Configuración → Pagos** y elegí **Conectar**.

La moneda del comercio (ARS) debe coincidir con la de la cuenta de Mercado Pago, si no la
conexión se rechaza. El token se guarda cifrado con `SECRET` y nunca vuelve al navegador. Si
lo renovás en Mercado Pago o cambiás `SECRET`, pegalo de nuevo. También existe la variable de
entorno `MERCADOPAGO_ACCESS_TOKEN` como fallback de instalación.

## Elegir qué se cobra

En **Servicios**, cada servicio tiene un ajuste **Pago online**:

- **Sin cobro**: la reserva funciona como siempre.
- **Opcional**: el cliente elige entre pagar ahora o pagar en el comercio (seña opcional).
- **Seña**: el cliente paga el monto que definas y el resto en el comercio.
- **Pago total**: el cliente paga el precio completo en ARS.

## Qué pasa cuando alguien reserva

1. El horario se retiene 15 minutos y el turno aparece en la agenda esperando pago
   (`pending_payment`).
2. El cliente paga en la página de Mercado Pago y vuelve a la página de reservas del host
   activo del comercio (`{slug}.nyspero.com.ar` o dominio propio).
3. Una vez pagado, el turno se confirma, el dinero queda como seña del turno y los workflows
   reciben el evento `appointment.created`. Antes no.
4. Si nadie paga, el turno se cancela y el horario queda libre.

Lo que cuenta es el estado de la orden en Mercado Pago, que Nyspero lee cuando vuelve el
cliente, en la notificación webhook y cada minuto hasta que se resuelve. El webhook es
idempotente, así que una notificación perdida o duplicada no cambia el resultado.

Un cliente tiene una sola reserva impaga a la vez. Reservar lo mismo retoma el pago abierto,
reservar otra cosa lo reemplaza, y la página de retorno permite cancelarlo.

## Pagos que llegan tarde

Algunos medios tardan, así que un pago puede terminar después de que se liberó el horario.
Las órdenes liberadas se vigilan 24 horas:

- Si el horario sigue libre, el turno se confirma.
- Si alguien más lo tomó, ya pasó, o el cliente desistió, el dinero se devuelve solo al
  cliente. Aparece bajo **Reembolsos** en **Configuración → Pagos**.

Los reembolsos salen de la cuenta de Mercado Pago del comercio, que necesita saldo. Cuando
Mercado Pago rechaza uno queda **Pendiente** y se reintenta cada hora. Mercado Pago permite
reembolsos hasta 180 días después del pago; cuánto tarda en llegar depende del banco del
cliente.

## Confirmación instantánea

Las notificaciones son opcionales. Sin ellas el pago se confirma al volver el cliente o en
unos minutos. Para que Mercado Pago avise de inmediato, copiá la URL que muestra
**Configuración → Pagos** en **Webhooks** de tu aplicación, con el evento **Order**. Debe ser
una dirección pública.

La notificación solo hace que Nyspero vuelva a leer la orden, así que nada depende de
confiar en ella.

## Qué no hace todavía

- **Los agentes de IA no cobran**: un turno reservado por [MCP](mcp.md) queda confirmado sin
  pago, aunque el servicio pida seña. Lo mismo vale para los turnos que carga el equipo.
- **Otros reembolsos son manuales**: para devolver dinero de un turno cancelado después de
  pagado, hacé el reembolso en Mercado Pago; Nyspero no lo registra.

## Probarlo sin plata real

1. En tu aplicación abrí las **Credenciales de prueba** y pegá ese Access Token. El comercio
   muestra **Cuenta de prueba**.
2. En **Cuentas de prueba**, creá una cuenta **Comprador** en Argentina. La cuenta vendedora
   de prueba ya existe.
3. Reservá en una ventana de incógnito. En la página de Mercado Pago elegí iniciar sesión con
   una cuenta y usá el usuario y contraseña del comprador. Si pide un código, está en los
   datos de esa misma cuenta.
4. Pagá con la tarjeta de prueba de tu aplicación, con `APRO` como nombre del titular para
   un pago aprobado o `OTHE` para uno rechazado.

Pagar como invitado o con una cuenta real contra un vendedor de prueba no funciona: la página
responde "No pudimos procesar tu pago" o "Una de las partes con la que intentas hacer el pago
es de prueba", y la orden queda impaga.
