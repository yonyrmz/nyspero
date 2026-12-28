# Seña con QR dinámico de Mercado Pago

Cuando un negocio activa **Cobrar con QR**, la confirmación de la reserva muestra un
**QR dinámico de Mercado Pago** (`qr_data`) para pagar la seña sin salir de la página. El
dinero va directo a la cuenta propia del comercio: Nyspero solo crea la orden y lee cómo
terminó. Los importes se expresan en pesos argentinos (ARS).

El turno queda en `pending_payment` hasta que Mercado Pago confirma la orden, por webhook o
por consulta periódica, reutilizando la misma máquina de estados de
[pagos online](payments.md). Checkout Pro sigue disponible como alternativa.

## Credenciales y permisos

Cada negocio conecta su propia cuenta desde **Configuración → Pagos**:

1. En [Mercado Pago Developers](https://www.mercadopago.com/developers), creá una aplicación
   con la cuenta del comercio.
2. Abrí **Credenciales de producción** (o **Credenciales de prueba** si estás probando) y
   activalas: rubro del comercio, sitio web y términos.
3. Copiá el **Access Token** de esa aplicación y pegalo en **Configuración → Pagos**, junto a
   **Conectar**. No hacen falta la Public Key ni el Client Secret.

Nyspero valida el token con `GET /users/me`: guarda el `id` como `accountId` de la
conexión, verifica que la moneda de la cuenta (`site_id`) coincida con la del comercio (ARS)
y detecta el modo prueba por la etiqueta `test_user`. El token se guarda cifrado con
`SECRET` en el servidor y nunca vuelve al navegador. Si lo renovás en Mercado Pago o
cambiás `SECRET`, pegalo de nuevo. También existe `MERCADOPAGO_ACCESS_TOKEN` como fallback
de instalación.

Para emitir QR hace falta, además, una **sucursal (store) y una caja (POS)** pertenecientes a
la cuenta que cobra. No tenés que darlas de alta a mano en el panel de Mercado Pago: Nyspero
las crea automáticamente al conectar la cuenta o al activar **Cobrar con QR**.

## Alta automática de sucursal y caja (POS)

El alta usa el `accountId` ya guardado al conectar la cuenta y es idempotente por negocio:

1. `GET /users/me` entrega el `user_id` de la cuenta de Mercado Pago.
2. `POST /users/{user_id}/stores` da de alta la sucursal del negocio y devuelve el
   `store_id`. Si la sucursal ya existe en esa cuenta, se reutiliza.
3. `POST /v1/pos` crea la caja con ese `store_id` y un `external_id` determinista
   `nyspero-{businessId}`, habilitada para QR dinámico. El `external_pos_id` resultante se
   guarda en `payment_connections`.

Como el `external_id` depende solo del negocio, activar el QR varias veces, desconectar y
volver a conectar la misma cuenta o reiniciar el proceso no genera cajas duplicadas: siempre
se reutiliza la misma POS.

## Activar "Cobrar con QR"

En **Configuración → Pagos**, una vez conectada la cuenta:

1. Activá el interruptor **Cobrar con QR** (`PUT /api/businesses/:id/payments`). Si todavía
   no hay sucursal ni POS para ese negocio, se crean en ese momento.
2. Copiá la URL de webhook que muestra la misma pantalla y registrala en **Webhooks** de tu
   aplicación de Mercado Pago, con el evento **Order (Mercado Pago)**. La URL es
   `{appUrl}/api/public/payments/mercadopago`, debe ser pública y conviene configurarla tanto
   en **Prueba** como en **Producción**.
3. En **Servicios**, configurá **Pago online** como _Opcional_, _Seña_ o _Pago total_ para que
   la reserva pida el cobro.

La activación es por negocio y no cambia el comportamiento de quienes no la encienden: esos
comercios siguen usando Checkout Pro sin ninguna regresión.

## Cómo se muestra y se confirma el QR

1. El cliente elige un horario en una reserva con seña. Nyspero retiene el turno **15
   minutos** y lo deja en `pending_payment`.
2. El servidor crea la orden QR con `POST /v1/orders`, usando `Authorization: Bearer
   <accessToken>`, `X-Idempotency-Key`, `type: "qr"`, `total_amount` como string,
   `external_reference` con el id del pago, `expiration_time: "PT15M"`,
   `config.qr` (`external_pos_id` y `mode: "dynamic"`) y
   `transactions.payments` con el monto.
3. La respuesta devuelve `id` (orderId) y `type_response.qr_data`. Nyspero guarda
   `orderId` y `qr_data` en `online_payments` y expone `qrData` en la respuesta de la
   reserva y en `GET /api/public/businesses/:slug/payments/:id`.
4. La pantalla de confirmación muestra el QR (reutilizando `BookingQr`) con el monto, una
   cuenta regresiva de vigencia de 15 minutos y el botón **Ya pagué / Verificar**, que
   consulta el estado del pago. Si el negocio no activó QR o no hay `qrData`, se muestra el
   botón de Checkout Pro.
5. El cliente escanea el QR con la app de Mercado Pago y paga la seña desde ahí; no ingresa
   datos de tarjeta en Nyspero.
6. La confirmación llega por cualquiera de tres vías: el webhook **Order (Mercado Pago)**
   en `/api/public/payments/mercadopago` (que llama a `notified(orderId)`), el botón de
   verificación / polling de la página o el barrido periódico del servidor (`settle`, que
   lee `GET /v1/orders/{id}`). Lo que manda es el estado de la orden en Mercado Pago: el
   webhook es idempotente y solo sirve de aviso para volver a leerla.
7. Al confirmarse, el turno pasa a `confirmed`, el dinero se registra como depósito y se
   emite `appointment.created`. Si nadie paga antes del vencimiento, Nyspero cancela la
   orden con `POST /v1/orders/{id}/cancel`, cancela el turno y libera el horario. Los pagos
   que llegan tarde y los reembolsos se manejan igual que en [pagos online](payments.md).

## Endpoints de Mercado Pago usados

Todas las llamadas llevan `Authorization: Bearer <accessToken>` del negocio y se hacen
siempre desde el servidor.

| Endpoint                       | Cuándo se usa                                            | Datos principales                                                                                                                                                                                                               |
| ------------------------------ | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /users/{user_id}/stores` | Alta de la sucursal del negocio al conectar o activar QR | `user_id` obtenido de `/users/me` (`accountId`); devuelve `store_id`                                                                                                                                                            |
| `POST /v1/pos`                 | Alta idempotente de la caja (POS) para QR                | `store_id` y `external_id: nyspero-{businessId}`; el `external_pos_id` se guarda en `payment_connections`                                                                                                                       |
| `POST /v1/orders`              | Creación de la orden de seña con QR                      | `type: "qr"`, `total_amount` string, `external_reference`, `expiration_time: "PT15M"`, `config.qr: { external_pos_id, mode: "dynamic" }`, `transactions.payments`, `X-Idempotency-Key`; devuelve `id` y `type_response.qr_data` |
| `POST /v1/orders/{id}/cancel`  | Vencimiento, abandono o reemplazo de la reserva          | `X-Idempotency-Key`; libera el horario si la orden no se pagó                                                                                                                                                                   |
| `GET /v1/orders/{id}`          | Confirmación por polling, verificación manual y barrido  | Compara `external_reference` y lee `status` (`processed`, `failed`, `canceled`, `refunded`)                                                                                                                                     |

Además, `GET /users/me` se usa al conectar la cuenta para validar el Access Token y
obtener `user_id`, `site_id` y las etiquetas de cuenta de prueba.

### Endpoints propios de Nyspero

| Endpoint                                        | Uso                                                                     |
| ----------------------------------------------- | ----------------------------------------------------------------------- |
| `PUT /api/businesses/:id/payments`              | Conectar el Access Token y activar o desactivar **Cobrar con QR**       |
| `GET /api/public/businesses/:slug/payments/:id` | Estado del pago para la página de confirmación, incluido `qrData`       |
| `POST /api/public/payments/mercadopago`         | Webhook **Order (Mercado Pago)**; solo dispara la relectura de la orden |

## Probarlo sin plata real

1. En tu aplicación abrí **Credenciales de prueba** y pegá ese Access Token en
   **Configuración → Pagos**. El comercio muestra **Cuenta de prueba**.
2. En **Cuentas de prueba**, creá una cuenta **Comprador** en Argentina. La cuenta vendedora
   de prueba ya existe.
3. Activá **Cobrar con QR**: se crean la sucursal y la POS de prueba con el token de prueba.
   Registrá la URL de webhook en la aplicación de prueba con el evento **Order**.
4. Reservá en una ventana de incógnito un servicio con seña. La confirmación muestra el QR
   generado con ese token; no se cobra plata real.
5. Para pagar, abrí la app de Mercado Pago con la cuenta **Comprador** de prueba iniciada y
   escaneá el QR. Verificá que el turno pase a `confirmed` por webhook o con **Ya pagué /
   Verificar**. Probá también dejar vencer los 15 minutos para ver la cancelación de la orden.

Pagar como invitado o con una cuenta real contra un vendedor de prueba no funciona: Mercado
Pago rechaza la operación y la orden queda impaga.

## Limitaciones y seguridad

- **La app de Mercado Pago del comprador es obligatoria**: el QR se escanea y se paga desde
  la aplicación, con sesión iniciada. Para pruebas, esa sesión debe ser la cuenta Comprador
  de prueba.
- **Pago único y con vencimiento**: cada QR corresponde a una orden con
  `external_reference` propia y expira a los 15 minutos (`PT15M`). No se puede reutilizar
  ni pagar en dos partes; si vence o se abandona, hay que generar una nueva reserva u orden.
- **El Access Token nunca se expone al frontend**: queda cifrado en el servidor y solo se
  usa para llamar a la API de Mercado Pago. `qr_data` no contiene credenciales; es el
  contenido del QR para que la app del comprador abra el pago.
- **Checkout Pro sigue disponible**: si el negocio no activa QR o no se genera `qrData`, la
  confirmación ofrece el botón de Checkout Pro con el flujo de siempre.
- **El estado de la orden manda**: el webhook puede perderse o duplicarse sin afectar el
  resultado, porque Nyspero siempre contrasta el estado con Mercado Pago.
- **Moneda y alcance**: la cuenta debe ser de Mercado Pago Argentina en ARS. Los turnos
  reservados por [MCP](mcp.md) o cargados por el equipo siguen confirmándose sin pago, como
  se describe en [pagos online](payments.md).

## Referencias

- [CONTRATO-F7-QR.md](../CONTRATO-F7-QR.md): contrato de la feature y referencia al
  contrato oficial de Orders API + QR de Mercado Pago (2026).
- [payments.md](payments.md): configuración de la cuenta, estados del pago, pagos tardíos y
  reembolsos.
