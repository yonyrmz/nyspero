# Mensajes a clientes y días por servicio

Esta guía explica cómo usar **Mensajes** en un comercio de depilación (y en cualquier servicio
que necesite preparar equipos o definir días de atención), desde la segmentación hasta la baja
del cliente.

Los clientes son fichas del negocio (`customers`), sin cuenta ni login, identificadas por
`phone` y/o `email`. Los turnos (`appointments`) guardan un código corto (`code`) que el
cliente puede citar. Todo se lee y escribe dentro del negocio activo con RLS: un profesional
ve su agenda, pero solo un administrador puede crear, programar o cancelar campañas.

## Crear una campaña paso a paso

En **Configuración → Mensajes** (solo administradores):

1. **Nombre**: algo reconocible para el historial, por ejemplo «Recordatorio de depilación láser».
2. **Segmento**: elegí el servicio, el rango de fechas de los turnos y el estado. La vista
   previa muestra cuántos clientes y qué último turno les corresponde antes de crear la campaña.
3. **Canal**: **Email (Resend, envío automático)** o **WhatsApp `wa.me` (link prellenado)**.
4. **Mensaje**: escribí el texto con variables y revisá el resultado en la vista previa.
5. **Programación** (opcional): podés dejarla para enviar de inmediato o fijar fecha y hora.
6. **Crear**: se guardan la campaña y una entrega por cliente destinatario, con una clave de
   deduplicación única (`msg:{campaignId}:{customerId}`), de modo que un cliente con varios
   turnos del mismo servicio nunca reciba dos mensajes en la misma campaña.

### Segmentación por servicio, fecha y estado

La segmentación cruza `customers` con `appointments` del negocio:

- **Servicio (`serviceId`)**: por ejemplo «Depilación láser» para no escribirle a quienes solo
  reservaron «Manicura».
- **Rango de fechas**: turnos entre una fecha y otra (inclusive), en la zona horaria del
  comercio. Sirve para hablarle a quienes tienen turno esta semana o al mes que viene.
- **Estado del turno**: `confirmed`, `cancelled`, `no_show`, `pending_payment`, `en_espera`,
  `en_atencion` o `completado`. Para un recordatorio normal usá `confirmed`; para recuperar
  turnos caídos podés filtrar `cancelled`.
- **Dedupe y último turno**: si un cliente tiene varios turnos dentro del segmento, aparece
  una sola vez y las variables se rellenan con su turno más reciente.
- **Baja**: quien tiene `opt_out_messages = true` se excluye de la vista previa y de toda
  campaña, sin excepciones.

Un segmento vacío se rechaza: no se crea una campaña sin destinatarios.

### Variables del mensaje

El compositor reemplaza estas variables con los datos reales de cada destinatario:

| Variable       | Qué pone                                     |
| -------------- | -------------------------------------------- |
| `{{nombre}}`   | Nombre del cliente                           |
| `{{apellido}}` | Apellido del cliente                         |
| `{{fecha}}`    | Fecha del último turno del segmento          |
| `{{hora}}`     | Hora de inicio del turno                     |
| `{{servicio}}` | Nombre del servicio del turno                |
| `{{codigo}}`   | Código corto del turno (`appointments.code`) |
| `{{negocio}}`  | Nombre del comercio                          |

Ejemplo para un comercio de depilación:

```text
Hola {{nombre}} {{apellido}}, te recordamos tu turno de {{servicio}} el {{fecha}} a las {{hora}} en {{negocio}}. Tu código es {{codigo}}. Si necesitás cambiarlo, respondé este mensaje. Si no querés recibir avisos, respondé BAJA.
```

Botón **Insertar variable**: agrega el placeholder al cursor para no tener que memorizar los
nombres. Ningún texto sin reemplazar (`{{...}}`) queda en la entrega guardada.

## Canales

### Email con Resend (envío automático)

El canal `email` requiere que el cliente tenga `email` cargado. Las entregas quedan en
`pending` y el sweeper del servidor las envía por la cuenta de email de la instalación:
**Resend** cuando está configurada `RESEND_API_KEY` (o SMTP, según [email.md](email.md)), con
el nombre del comercio como remitente y las respuestas al email del comercio.

- Incluye un pie de baja en el texto.
- El historial registra estado (`pending`, `sent`, `failed`, `skipped`), fecha de envío y error
  cuando corresponde. Los fallos pasajeros se reintentan; un rechazo definitivo o un cliente
  sin email no bloquea a los demás destinatarios.
- Un mismo correo no se envía dos veces: la clave de dedupe se comprueba en cada barrido.
- Sin credenciales de email configuradas, las entregas no se envían y el estado lo indica.

Antes de difundir a toda la lista, probá la cuenta de email desde **Canales → Email** o creá
una campaña con un segmento acotado a un turno real y autorizado.

### WhatsApp `wa.me` (link prellenado, sin envío automático)

El canal `wa_me` requiere que el cliente tenga `phone` cargado y que el comercio tenga su
número configurado. Por cada destinatario se genera
`https://wa.me/<número del negocio>?text=...` con el mensaje ya renderizado y una línea
**BAJA**, y la entrega queda en estado `ready`.

Puntos importantes:

- **Nyspero no envía nada por WhatsApp**: el link se muestra en la tabla de entregas con
  **Abrir WhatsApp** y copia de texto. Quien lo abre (el comercio desde su teléfono o el
  propio cliente) completa el envío en WhatsApp. Por eso no hay confirmación automática de
  entrega ni de lectura.
- **No requiere cuenta de Meta ni plantillas aprobadas**, y no tiene costo por mensaje de
  parte de Nyspero.
- El número del link se normaliza a formato internacional sin `+` ni espacios, y el texto va
  codificado en la URL. Conviene mantener el mensaje breve y sin caracteres que dificulten
  copiarlo.
- No se dispara ningún envío automático al crear la campaña ni en el sweeper; las entregas
  permanecen `ready` hasta que alguien usa el link.

## Programación y cancelación

Si se fija `scheduled_at`, la campaña queda `scheduled` y el sweeper la procesa cuando llega
esa hora, respetando el límite de entregas por tick y los reintentos de email. Las campañas
sin programación quedan listas para procesarse en el siguiente tick.

Mientras la campaña esté `draft`, `scheduled` o `sending`, se puede **Cancelar** desde el
historial: pasa a `cancelled` y las entregas pendientes no se envían. Una campaña `sent` no
se cancela, porque sus mensajes ya salieron (o sus links ya fueron generados).

## Baja y «no molestar»

Cada cliente puede pedir que no se le escriba más. Desde la ficha del cliente o desde el
endpoint de opt-out del panel se marca `opt_out_messages = true`:

- El cliente deja de aparecer en la vista previa y en cualquier campaña nueva, tanto por email
  como por `wa.me`.
- No se borra el historial de turnos ni de entregas anteriores.
- Los textos incluyen una vía de baja: pie de baja en email y línea **BAJA** en `wa.me`. Si un
  cliente responde `BAJA` por WhatsApp o pide la baja por otro canal, el comercio marca el
  opt-out en la ficha para que el sistema lo respete automáticamente.
- El opt-out es reversible: si el cliente pide volver a recibir avisos, se vuelve a
  `false` y vuelve a entrar en los segmentos.

No se envían mensajes a clientes sin `email` (canal `email`) ni sin `phone` (canal `wa_me`).

## Días hábiles y anticipación por servicio

Algunos tratamientos requieren equipos, insumos o profesional específico, y no se pueden
hacer cualquier día ni con poco aviso. En **Configuración → Servicios** cada servicio define:

- **Días disponibles (`available_weekdays`)**: array de enteros con weekday ISO,
  `1 = lunes` … `7 = domingo`. Si se deja vacío (`null`), el servicio se ofrece todos los
  días en que el comercio tenga horario abierto.
- **Anticipación mínima (`minLeadHours`)**: horas de preparación necesarias antes del turno.
  `null` o `0` significa sin anticipación adicional.

Ejemplo: «Depilación láser, martes/jueves/sábado (`[2, 4, 6]`), 24 h de anticipación». La
página de reservas y las consultas de disponibilidad (`slotsForDate` / `slotsBetween`) solo
muestran horarios de esos días que además estén a al menos 24 h de la hora actual. Si el
comercio cierra un feriado o un profesional tiene un bloqueo, esas restricciones se siguen
aplicando encima. Los servicios sin ambos campos mantienen el comportamiento de siempre.

Esta configuración evita tanto turnos imposibles de preparar como mensajes recordando
tratamientos que no se van a poder realizar.

## Camino futuro a WhatsApp Cloud API

El modelo de campañas y entregas está pensado para sumar **WhatsApp Cloud API** sin cambiar
la forma de segmentar, redactar ni registrar envíos: campaña, destinatarios, texto
renderizado, `dedupe_key` e historial de entregas ya están separados del canal.

Para habilitar el envío automático por WhatsApp hará falta conectar el número de Meta,
crear y aprobar plantillas de mensajes iniciados por el comercio (ver
[whatsapp.md](whatsapp.md)) y asociar el estado de entrega y lectura que devuelve el webhook
a las filas de `message_deliveries`. Hasta entonces, el canal disponible es `wa.me`, sin
costo por mensaje y sin dependencia de Meta.

## Límites y buenas prácticas

- No se envían mensajes reales a clientes sin autorización del comercio.
- Revisá siempre la vista previa antes de crear una campaña: confirma el servicio, las
  fechas, el estado y que no aparezca nadie dado de baja.
- Los administradores son los únicos que pueden gestionar campañas y opt-out; los
  profesionales reciben `403` en estas rutas.
- Ningún token de Resend ni de integraciones se expone en la UI ni en las respuestas de la API.
