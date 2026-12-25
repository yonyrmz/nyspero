# Google Calendar y Google Meet

Cada persona del equipo puede conectar su propia cuenta de Google. Sus turnos aparecen en su
Google Calendar, en un calendario con el nombre de cada comercio, y los servicios online reciben
un enlace de Google Meet al reservarse.

Es un solo sentido: Nyspero escribe en Google y nunca lee de vuelta. Los cambios hechos en los
eventos de Google no se reflejan en Nyspero.

## Qué ve la gente

- **Mi cuenta → Google Calendar**: **Conectar Google Calendar** abre la pantalla de consentimiento
  de Google. Una vez conectada, cada comercio donde trabaja la persona tiene un interruptor:
  - un **profesional** ve sus propios turnos;
  - un **propietario o admin** ve los de todo el equipo, o solo los de los profesionales que
    elige.
- En Google, Nyspero crea un calendario por comercio, con el nombre del comercio (y lo renombra
  si cambia), en la zona horaria del comercio (`America/Argentina/Buenos_Aires` por defecto).
  Se puede ocultar o recoloriar como cualquier otro calendario.
- Cada evento lleva en el título el nombre del cliente y el servicio. La descripción incluye
  teléfono y email del cliente, servicio, profesional, lugar, precio en ARS, código de turno,
  respuestas del formulario y link a la agenda.
- Los turnos nuevos, movidos y cancelados se escriben al hacer el cambio. Cuando Google no
  responde, se reintenta un minuto después y con esperas crecientes.
- **Desconectar** pregunta si se borran los calendarios del comercio de Google o se conservan, y
  revoca el acceso de Nyspero.

## Servicios online

En **Servicios**, **Dónde ocurre** puede ser **Online (Google Meet)** una vez configurado Google
Calendar en la instalación. Cuando se reserva un servicio online:

1. El calendario del profesional crea el evento con una videollamada de Google Meet e invita
   al cliente (si dejó email), para que entre sin pedir permiso. Google le envía la invitación,
   y también los avisos de reprogramación o cancelación.
2. El enlace de la llamada queda guardado en el turno: la página de reservas lo muestra con
   **Unirse a la videollamada**, y también la agenda y las apps del teléfono.
3. Los mensajes lo usan también. `{{appointment.meeting_link}}` es el enlace y
   `{{appointment.location_address}}` toma el enlace en lugar de una dirección, así que las
   plantillas listas de `wa.me`, WhatsApp, email y SMS dicen dónde unirse sin cambios.

La página de reservas solo ofrece un servicio online con profesionales que tienen el calendario
conectado, porque alguien tiene que abrir la llamada. Un comercio sin profesionales necesita
un propietario o admin conectado. Los turnos que el equipo carga desde la agenda siempre se
permiten; sin calendario conectado no tienen llamada y la agenda lo indica.

El cliente ve la descripción del evento al que fue invitado, así que el enlace a la agenda se
omite de esa descripción.

## Configuración en tu instalación

Necesitás un proyecto de Google Cloud con un cliente OAuth. Es gratis.

1. En la [consola de Google Cloud](https://console.cloud.google.com/), creá un proyecto (o usá
   uno) y habilitá la **Google Calendar API**.
2. Abrí **Google Auth Platform**:
   - **Branding**: nombre de la app, email de soporte y tu dominio como dominio autorizado
     (`nyspero.com.ar` o el dominio propio que uses).
   - **Audience**: **External** (o **Internal** si todos usan tu Google Workspace).
   - **Data Access**: agregá `openid`, `.../auth/userinfo.email` y
     `https://www.googleapis.com/auth/calendar.app.created`. Los tres son no sensibles:
     Nyspero solo alcanza los calendarios que crea, nunca los eventos personales.
   - **Clients → Create client → Web application**, con esta URI de redirección autorizada:
     `https://<host de la instalación>/api/integrations/google/callback`, por ejemplo
     `https://nyspero.com.ar/api/integrations/google/callback`.
3. Definí el client id y el secret, y reiniciá:

   ```bash
   GOOGLE_CLIENT_ID=1234567890-abc.apps.googleusercontent.com
   GOOGLE_CLIENT_SECRET=GOCSPX-...
   ```

Google muestra el secret solo al crear el cliente. Sin ambas variables la función queda oculta.

Mientras la app está en **Testing**, solo los usuarios de prueba listados en **Audience** pueden
conectar y Google les pide reconectar cada 7 días. Publicala para evitarlo. Con solo estos
scopes, Google revisa únicamente el nombre y el logo de la app, si los pusiste.

### Varios hostnames

Google devuelve a la gente a una dirección exacta. Si tu instalación responde en varios hostnames
(apex, `{slug}.nyspero.com.ar` y dominios propios), registrá uno como URI de redirección y
definilo en `GOOGLE_REDIRECT_URL`. Cada consentimiento lleva la dirección de origen en `state`
(firmado con `SECRET`); leela con `stateOrigin` de `apps/server/src/lib/google-calendar.ts` y
redirigí al mismo path en ese host, con la misma query. La instalación valida todo de nuevo al
recibir el pedido.

## Para desarrolladores

- `src/lib/google-calendar.ts`: ida y vuelta del consentimiento, tokens y llamadas a Calendar API
  sobre `fetch`. `GOOGLE_OAUTH_URL` y `GOOGLE_API_URL` permiten apuntar a otro lugar (tests
  usan un fake).
- `src/lib/calendar-sync.ts`: a quién le toca cada turno, calendarios del comercio, escritura y
  reintentos. Los reintentos corren con el `sweep()` de las automatizaciones.
- `src/routes/calendar.ts`: `/api/integrations/google/start` y `/callback`, y
  `GET`/`PATCH`/`DELETE /api/me/calendar`.
- Los tokens se cifran con `SECRET` (`src/lib/secrets.ts`) y nunca salen del servidor.
