# Política de seguridad de Nyspero

Nyspero es un SaaS multi-tenant de turnos para comercios argentinos y trata datos personales de
clientes y de equipos de esos comercios, por lo que las reportes de seguridad se toman en serio.

**Repositorio previsto:** `https://github.com/yonyrmz/nyspero`.
**Correo de seguridad:** `[PENDIENTE: definir correo de seguridad de Nyspero]`.

## Cómo reportar una vulnerabilidad

**No abras un issue público.** Reportala en privado:

- Por correo a `[PENDIENTE: definir correo de seguridad de Nyspero]`, o
- En la pestaña **Security** del repositorio previsto, si ya está habilitado **Report a vulnerability**.

Incluí la versión (o commit), cómo reproducir el problema y qué podría hacer un atacante.
Acusamos recibo en unos días y mantenemos el seguimiento hasta que esté resuelto. Podemos
reconocer tu reporte en las notas de la versión si lo deseás.

## Versiones soportadas

Las correcciones de seguridad van en el último release de la versión major actual (por ejemplo
`1.5.1` → `1.5.2`). Actualizá a esa versión para estar protegido; el procedimiento está en
[docs/self-hosting.md](docs/self-hosting.md#actualización).

## Tratamiento de datos personales

- **Responsable del tratamiento**: cada comercio es responsable de los datos de sus clientes
  (nombre, teléfono, email, dirección, respuestas del formulario de reserva, notas, fecha de
  nacimiento, DNI y género cuando se solicitan) y de los de su equipo. Nyspero actúa como
  plataforma que aloja y procesa esos datos por cuenta del comercio, y como responsable de los
  datos de las cuentas de administración y facturación del SaaS.
- **Aislamiento entre comercios**: el tenant se deriva del `Host` resuelto (subdominio
  `{slug}.nyspero.com.ar` o dominio propio verificado) o de la sesión/API key validada contra
  ese host; nunca se acepta `businessId` editable del cliente. La base PostgreSQL aplica además
  Row Level Security con un rol de runtime `NOBYPASSRLS`.
- **Finalidad**: gestionar turnos, cobrar señas en ARS, enviar confirmaciones y recordatorios,
  procesar encuestas y alimentar integraciones configuradas por el comercio (Mercado Pago,
  Resend, `wa.me`, WhatsApp Cloud API, Twilio, Google Calendar/Meet y webhooks). No se venden
  datos ni se usan con fines publicitarios.
- **Datos de pago**: los datos de tarjeta se ingresan en la página de Mercado Pago y nunca pasan
  por los servidores de Nyspero; solo se guarda el estado del pago y los identificadores de
  la orden.
- **Conservación y borrado**: el historial de entregas de workflows y avisos se conserva 30 días.
  El comercio puede eliminar o fusionar clientes desde el panel y borrar su negocio con todos
  sus datos asociados. Las copias de seguridad deben administrarse con la misma política de
  retención que la base.
- **Derechos de las personas**: en el marco de la Ley 25.326 de Protección de Datos Personales y
  normativa complementaria, quien quiera ejercer derechos de acceso, rectificación o supresión
  puede contactar al comercio que reservó el turno y, para datos de la plataforma, a
  `[PENDIENTE: definir correo de privacidad de Nyspero]`.
- **Transferencias**: los webhooks salen solo por HTTPS y nunca hacia la red interna del
  servidor salvo que se habilite expresamente `WEBHOOKS_ALLOW_PRIVATE=true`.

## Qué está implementado

- **Base de datos**: todas las consultas usan Drizzle con valores parametrizados, nunca
  concatenados en SQL.
- **Acceso**: contraseñas hasheadas con scrypt (mínimo 10 caracteres), límites de intentos por
  red y espera de 15 minutos tras 5 contraseñas actuales incorrectas. Cada ruta de comercio
  verifica pertenencia y rol, y los registros se buscan siempre dentro del comercio.
- **Sesiones**: cookie `HttpOnly`, `SameSite=Lax` y `Secure` cuando `APP_URL` usa `https`.
  Los cambios requieren origen propio (`APP_URL` o `requestOrigin` del host resuelto).
- **Framing**: las páginas rechazan ser incrustadas (`X-Frame-Options`), con excepción de la
  página pública abierta con `?embed` para el sitio del comercio ([docs/embed.md](docs/embed.md)).
- **Claves de agentes y webhooks**: las claves MCP con prefijo `ny_` se guardan hasheadas y se
  muestran una sola vez. Cada entrega de workflow lleva `X-Nyspero-Signature`
  (HMAC-SHA256 de `<timestamp>.<body>` con `x-nyspero-timestamp`, `x-nyspero-event`,
  `x-nyspero-delivery`, `x-nyspero-test` y `x-nyspero-client-ip` cuando aplica); el JWT opcional
  firma con `iss: "nyspero"`.
- **Secretos**: credenciales de integraciones y tokens se cifran con `SECRET` y nunca vuelven
  al navegador.
- **Reservas**: protección contra bots y floods autohospedada (prueba de trabajo ALTCHA,
  límites por red, teléfono y email, y freno ante picos).
