# Notificaciones push

Nyspero incluye la infraestructura de notificaciones y no un proveedor de push. Una instalación
por defecto no envía nada, no necesita cuenta en ningún lado y no tiene costo:
`PUSH_PROVIDER` es `none`.

## Qué se notifica

Cuando un turno se reserva, se mueve o se cancela, desde la página pública, el panel web, una
app del teléfono o un agente de IA, reciben una notificación:

- los propietarios de la instalación y los admins del comercio, por todo turno;
- el profesional asignado, por los suyos; si el turno pasa a otra persona, también se entera
  quien lo tenía antes.

Quien hizo el cambio no recibe una. Cada notificación queda guardada en el servidor, así que
las apps las listan, cuentan los no leídos en una campana en la agenda y en el ícono, y las
marcan como leídas al abrirlas. Esto funciona con o sin push.

## La limitación que conviene leer primero

En iOS y Android, las credenciales de push pertenecen a la app, no al servidor. Apple emite
una clave APNs a la cuenta de desarrollador que publica la app; Google emite un sender de
Firebase Cloud Messaging al nombre de paquete. Un servidor solo puede notificar a una app
compilada con las credenciales que su proveedor envía con.

Por eso el push viene con compilar tu propia app: bajo tu bundle identifier y package name, con
tu clave APNs y tu proyecto de Firebase (ver el `WHITELABEL.md` de cada app). Después elegís
el proveedor y retenés las claves.

## Cómo funciona

1. **Dispositivos**: al iniciar sesión, una app cuyo build tiene push pregunta al servidor si
   envía notificaciones (`GET /api/mobile/settings`). Si es así y la persona las habilita,
   registra el token que dio Apple o Google: `POST /api/mobile/devices` con `token`,
   `platform` (`ios` o `android`) y, en iOS, `environment` (`sandbox` para builds de
   desarrollo). El dispositivo queda atado a esa sesión: salir, o terminar la sesión, lo
   desactiva. Desactivar las notificaciones en la app lo borra (`DELETE /api/mobile/devices`).
2. **Notificaciones**: `GET /api/me/notifications?businessId=…` lista las últimas de la
   persona con el conteo de no leídas para ese comercio y para todos;
   `POST /api/me/notifications/read` marca algunas, las de un comercio o todas como leídas.
3. **Un proveedor** entrega cada notificación a los dispositivos de la persona.

## Proveedores

### `none` (por defecto)

No envía nada. Las apps igual muestran sus notificaciones y contadores.

### `webhook`

Cada notificación se envía como JSON por POST a una URL que controles, y vos la entregás
desde ahí: por APNs y FCM directo, o por cualquier servicio que ya uses.

```bash
PUSH_PROVIDER=webhook
PUSH_WEBHOOK_URL=https://tuserver.com.ar/nyspero-push
PUSH_WEBHOOK_SECRET=un-secreto-compartido   # opcional; se envía como Bearer token
```

El cuerpo:

```json
{
  "userId": "…",
  "title": "Nueva reserva",
  "body": "Ana Pérez · Corte clásico · sáb, 14 nov, 16:30 · con Juan",
  "badge": 3,
  "data": {
    "kind": "appointment_booked",
    "notificationId": "…",
    "businessId": "…",
    "appointmentId": "…",
    "startsAt": "2026-11-14T19:30:00.000Z"
  },
  "devices": [{ "token": "…", "platform": "ios", "environment": "production" }]
}
```

`kind` es `appointment_booked`, `appointment_rescheduled` o `appointment_cancelled`.
`userId` es la persona a la que va, tal como la conoce esta instalación. `badge` es su
conteo de no leídas, para el número del ícono de la app. Respondé `200`; para que el
servidor olvide tokens que nunca más van a servir, respondé `{ "invalidTokens": ["…"] }`.

Lo que esperan recibir las apps:

- **iOS**: una alerta APNs con `title`, `body`, `badge` y las claves de `data` al nivel
  superior del payload.
- **Android**: un mensaje de datos FCM con `title`, `body`, `badge` (como string) y las
  claves de `data`.

Cada app lo lee en un solo archivo (`Rules/NotificationData` en ambas), así que un build que
reciba otro sobre solo cambia ese archivo.

### Proveedor propio

Un despliegue que corre el servidor desde el código puede pasarle a `createApp` un proveedor
`push`: un objeto con un método `send(message)` que recibe el mismo cuerpo que el webhook.
