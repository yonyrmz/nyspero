# Workflows (webhooks salientes)

Cada comercio puede enviar los datos de un turno a cualquier sistema que acepte webhooks cuando
algo pasa: una plataforma de automatización, un CRM, un bot de WhatsApp o tu propia API. Se
configuran en **Configuración → Workflows**.

Un workflow se arma sobre un lienzo que empieza vacío: agregás el **disparador** (qué tiene que
pasar con el turno) y después usás los botones **+** entre nodos para agregar pasos:

- **Enviar por `wa.me`**: genera un enlace prellenado sin costo por mensaje, con nombre del
  comercio, servicio, fecha/hora y el host activo del tenant; el cliente abre WhatsApp y envía.
- **Enviar WhatsApp**: mensaje con plantilla aprobada por WhatsApp Cloud API
  ([docs/whatsapp.md](docs/whatsapp.md)).
- **Enviar email**: correo del cliente por Resend o SMTP ([docs/email.md](docs/email.md)).
- **Enviar SMS**: mensaje de texto por Twilio ([docs/sms.md](docs/sms.md)).
- **Avisar a otro sistema**: envía los datos del turno a un webhook (hasta 5 pasos de envío
  por flujo).
- **Esperar**: pausa el flujo; los pasos posteriores salen cuando pasa ese tiempo.

Así, "reservado → avisar al bot → esperar 1 día → avisar al CRM" es un solo flujo. Hacés clic
en un nodo para configurarlo en el panel lateral, o en el ícono de basura de su esquina para
quitarlo. También podés partir de una plantilla (recordatorio 1 hora antes, aviso de nueva
reserva, pedido de reseña) y solo pegar la dirección del sistema receptor.

**Probar** envía el evento de inmediato a cada paso (se saltan las esperas), usando uno de tus
turnos reales o datos de ejemplo (los pasos de `wa.me`, WhatsApp y email necesitan un turno
real), y cada nodo muestra cómo respondió el sistema (estado, tiempo, respuesta y datos
enviados). Las pruebas funcionan incluso antes de guardar y nunca modifican un turno.

## Cuándo corren

| Disparador                    | Evento                    | Cuándo arranca el flujo                                                       |
| ----------------------------- | ------------------------- | ----------------------------------------------------------------------------- |
| Cuando se reserva un turno    | `appointment.created`     | Al instante, desde la página, el panel, un agente de IA o el cobro de la seña |
| Cuando se reprograma un turno | `appointment.rescheduled` | Al instante, con `previous_date` y `previous_time`                            |
| Cuando se cancela un turno    | `appointment.cancelled`   | Al instante                                                                   |
| Cuando el cliente no viene    | `appointment.no_show`     | Al instante, al marcar "No-show"                                              |
| Se acerca un turno            | `appointment.reminder`    | X minutos, horas o días antes del inicio                                      |
| Cuando termina un turno       | `appointment.followup`    | Al terminar (agregá un paso de espera para pedir la reseña después)           |

Solo el recordatorio tiene tiempo propio, porque una espera no puede ir hacia atrás; los demás
disparadores arrancan en el momento del hecho y los pasos **Esperar** envían más tarde. Las
esperas se acumulan: un paso después de "esperar 10 minutos" y "esperar 1 hora" sale 1 hora y
10 minutos después de arrancar el flujo. Si el turno se cancela o se marca no-show mientras un
paso está esperando, no se envía (se marca como omitido), salvo que el flujo haya arrancado
justo por ese cambio; los pasos inmediatos siempre salen.

Los recordatorios salen una vez por turno confirmado y solo si se reservó antes de ese momento
(un turno reservado 30 minutos antes no recibe el recordatorio "1 hora antes"). Si el turno se
mueve, su recordatorio se reprograma para el nuevo horario; los cancelados no reciben ninguno.
Nyspero revisa cada 15 segundos; si el servidor estuvo caído cuando vencía un recordatorio,
igual sale hasta 15 minutos después.

## Qué envían

Un paso **Avisar a otro sistema** se configura en cuatro partes, para llamar a cada sistema
como ese sistema pide:

1. **Dirección**: método (`POST`, `PUT` o `PATCH`) y URL que da el receptor. Debe ser
   `https://`: los turnos llevan datos personales de clientes, así que solo cruzan internet
   cifrados. `http://` se acepta únicamente para direcciones de tu propia red (ver abajo).
2. **Autenticación** (opcional), las formas habituales de verificar quién llama:

   | Opción      | Qué envía Nyspero                                                                                                                                                                                                    |
   | ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | Ninguna     | Nada adicional.                                                                                                                                                                                                      |
   | Basic Auth  | `Authorization: Basic …` con usuario y contraseña                                                                                                                                                                    |
   | Header Auth | Un header con nombre y valor, por ejemplo `Authorization: Bearer <token>` o `X-Api-Key: <clave>`                                                                                                                     |
   | JWT Auth    | `Authorization: Bearer <jwt>`: JWT firmado con HS256 y tu secreto, nuevo en cada envío y válido 5 minutos. Claims: `iss` (`nyspero`), `event`, `delivery`, `iat`, `exp`. El receptor lo valida con el mismo secreto. |

3. **Headers** (opcional): cualquier otro header que pida el receptor, como un id de cuenta.
4. **Cuerpo**: armado por **campos** o escrito como **JSON**.

"Ver cómo se envía", al pie del panel, muestra la request completa con datos de ejemplo, y
**Probar este paso** la envía.

### Los datos del turno

Los datos vienen en tres grupos y cada pieza se nombra por grupo y nombre:
`{{customer.first_name}}` es el nombre del cliente y, en un cuerpo armado por campos, llega
como `customer.first_name`. **Insertar datos**, arriba de los cuadros de mensaje y JSON,
lista los grupos (Turno, Cliente, Comercio); abrí uno para ver sus datos con un ejemplo, o
buscá en todos.

| Grupo         | Datos                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| —             | `event` (`appointment.created`, `appointment.reminder`…)                                                                                                                                                                                                                                                                                                                                                                    |
| `appointment` | `code`, `status`, `date` (YYYY-MM-DD), `time`, `time_text` (16:30), `end_time`, `weekday`, `date_text`, `starts_at` y `ends_at` (ISO, UTC), `service`, `duration_minutes`, `professional`, `price` (número, en ARS), `price_text`, `booked_via` (`online`, `admin` o el nombre de la clave `ny_…`), `answers`, `previous_date`, `previous_time`, `survey_link` (solo cuando termina el turno, ver [surveys.md](surveys.md)) |
| `customer`    | `name`, `first_name`, `last_name`, `phone` (`+5491123456789`), `phone_digits` (`5491123456789`, como esperan las APIs de WhatsApp), `email`                                                                                                                                                                                                                                                                                 |
| `business`    | `name`, `phone`, `address`, `booking_page` (`https://{slug}.nyspero.com.ar` o dominio propio), `time_zone` (`America/Argentina/Buenos_Aires`)                                                                                                                                                                                                                                                                               |

Las fechas y horas están en la zona horaria del comercio.

### Cuerpo por campos

Todos los datos por defecto, o solo los que elijas, anidados por grupo, más un **mensaje**
opcional con placeholders y **campos extra** (en Avanzado):

```json
{
  "event": "appointment.reminder",
  "appointment": { "code": "5NSQL5", "time": "16:30" },
  "customer": { "first_name": "Laura", "phone_digits": "5491123456789" },
  "message": "Hola Laura, tu turno de Corte clásico es a las 16:30. Código 5NSQL5."
}
```

### Cuerpo como JSON

Cuando el receptor espera su propio formato, escribí ese JSON y agregá los datos con **Insertar
datos**: van donde está el cursor o, si todavía no hiciste clic en el cuadro, como una
propiedad más al final. Dentro de comillas un dato entra como texto, con comillas y saltos de
línea escapados; solo entra como su valor JSON (número, objeto o `null`), y un grupo entero
(`{{customer}}`) entra como objeto. Por ejemplo, un servicio de notificaciones de WhatsApp que
espera teléfono, variables y botones:

```json
{
  "phone": "{{customer.phone_digits}}",
  "variables": { "contact_name": "{{customer.first_name}}" },
  "buttons": ["Confirmar", "Cambiar horario", ""],
  "context": "Turno de {{appointment.service}} el {{appointment.date_text}} a las {{appointment.time}}. Código {{appointment.code}}.",
  "price": {{appointment.price}}
}
```

sale como:

```json
{
  "phone": "5491123456789",
  "variables": { "contact_name": "Laura" },
  "buttons": ["Confirmar", "Cambiar horario", ""],
  "context": "Turno de Corte clásico el viernes, 23 de octubre a las 16:30. Código 5NSQL5.",
  "price": 18000
}
```

El JSON se valida antes de guardar: debe ser válido, ser un objeto y usar solo los datos de
arriba. Pasar un paso de campos a JSON arranca el JSON desde lo que venía enviando.

### Headers que agrega Nyspero

Cada pedido se envía con `Content-Type: application/json` y con estas cabeceras, que tus
headers propios y la autenticación no pueden reemplazar:

- `x-nyspero-event`: nombre del evento.
- `x-nyspero-delivery`: id único, para ignorar repetidos.
- `x-nyspero-timestamp`: segundos Unix.
- `X-Nyspero-Signature`: `sha256=` + HMAC-SHA256 de `<timestamp>.<body>` con el secreto de
  firma del workflow (mostrado en su configuración).
- `x-nyspero-test`: `true` en las pruebas.
- `x-nyspero-client-ip`: IP del cliente cuando se propaga desde el servidor.

Validar la firma en Node.js:

```js
import { createHmac, timingSafeEqual } from "node:crypto";

function fromNyspero(rawBody, headers, secret) {
  const expected = `sha256=${createHmac("sha256", secret)
    .update(`${headers["x-nyspero-timestamp"]}.${rawBody}`)
    .digest("hex")}`;
  const given = String(headers["x-nyspero-signature"] ?? "");
  return (
    given.length === expected.length && timingSafeEqual(Buffer.from(given), Buffer.from(expected))
  );
}
```

Si usás JWT Auth, verificá también que `iss` sea `"nyspero"`.

## Cómo corre

No hay cron ni servicio extra: un loop chico dentro del servidor de Nyspero despierta cada
15 segundos. Los cambios de turnos encolan sus avisos en la base al instante (cada uno con el
vencimiento resultante de las esperas previas); en cada pasada el loop también busca turnos
cuyo recordatorio o seguimiento llegó y los encola (una vez cada uno), y envía lo que está
debido. La cola vive en PostgreSQL, así que nada se pierde al reiniciar.

## Entregas y reintentos

Cualquier respuesta 2xx cuenta como recibida. Si no (error, timeout de 10 segundos o sin
respuesta), Nyspero reintenta a los 1, 5 y 30 minutos y después marca el envío como fallido.
Cada paso se envía y reintenta por separado, así que un sistema caído no frena a los demás.
La configuración del workflow muestra los últimos envíos, y **Envíos** en el menú de cuenta
(para quien administra la instalación) muestra los de todos los comercios, con filtros. Las
pruebas llevan la cabecera `x-nyspero-test: true` y `"test": true` en los cuerpos armados por
campos (un cuerpo JSON se envía tal cual). El historial se conserva 30 días.

## Direcciones dentro de tu red

Por seguridad, en producción los workflows no pueden postear a direcciones dentro de la red
del servidor (localhost, IPs privadas, otros contenedores), para que un comercio no pueda
alcanzar servicios internos. Si tu receptor corre al lado de Nyspero (por ejemplo en la misma
red de Docker), definí `WEBHOOKS_ALLOW_PRIVATE=true`. Esas direcciones (`localhost`, IP
privada o nombre de contenedor, como `http://crm:8080/hooks`) pueden usar `http://`.

## Medición de las cuentas de la instalación

Los mensajes que un flujo envía por las cuentas propias de la instalación (el número de
WhatsApp, email o SMS configurados en el entorno, compartidos por todos los comercios) pueden
ser retenidos y contados por quien despliega Nyspero mediante `createApp({ meter })`:

- `allows(message)` se consulta antes de cada envío. Si dice que no, el paso se omite con
  `default_account_held` y el historial lo indica.
- `counts(message)` se llama después del envío (para SMS, una vez que Twilio informa el
  costo) y devuelve por qué se contó, que el historial muestra junto al costo del proveedor.

Los mensajes enviados con las cuentas propias de un comercio nunca pasan por el meter. Sin
meter, todo sale y no se cuenta nada.
