# Encuestas

Después de un turno, Nyspero puede hacerle al cliente una pregunta: cómo califica la visita,
de 1 a 5 estrellas, y un comentario si quiere. Las respuestas aparecen en **Encuestas** en el
menú.

## Cómo activarlas

**Encuestas → Configuración**:

- **Enviar encuestas**: activo o inactivo. Mientras está inactivo, el paso de encuesta de un
  workflow se omite.
- **El link sirve durante**: 24 horas, 48 horas o 7 días, contados desde el envío. Pasado ese
  tiempo el link dice que la encuesta cerró.

La misma pestaña muestra lo que verá el cliente.

## Cómo se envían

Una encuesta va en un [workflow](workflows.md) que corre **cuando termina un turno**, así que
espera a que pase la visita y nunca sale por un turno cancelado o no-show.
**Crear el flujo de encuesta en** WhatsApp, email o SMS, en Configuración, arma uno: espera
una hora después del turno y envía la encuesta por ese canal. Podés cambiar la espera o el
mensaje:

- **`wa.me` / WhatsApp**: la plantilla lista `encuesta_cita`, una vez aprobada por Meta
  (ver [whatsapp.md](whatsapp.md)), o una plantilla propia con una variable cargada con
  **Link de encuesta** (`{{appointment.survey_link}}`).
- **Email** o **SMS**: el mensaje **Encuesta de satisfacción** (por Resend o Twilio).
- **Webhook**: agregá **Link de encuesta** a los datos que envías, o poné
  `{{appointment.survey_link}}` en el mensaje o en tu JSON.

El link solo existe en workflows que corren cuando termina un turno; en otros queda vacío.
**Probar** con uno de tus turnos envía el link real de ese turno, abierto desde ese momento
(y contado para los 30 días del cliente); con datos de ejemplo envía un link de ejemplo que no
abre nada.

## Reglas

- **Un link por turno**, creado cuando se encola el paso. Sus horas empiezan cuando sale el
  mensaje.
- **Una respuesta por link**. Abrirlo de nuevo muestra el agradecimiento.
- **Como máximo una encuesta cada 30 días por cliente**, por más veces que venga. Un paso que
  intentaría enviar otra se omite y el historial del workflow dice por qué.
- La página muestra el nombre y logo del comercio, el servicio, el profesional y el día, nada
  más, en el idioma y color del comercio. Se pide a los buscadores que no la indexen.

## Leer las respuestas

**Encuestas → Respuestas**, por período de turnos, un profesional o todos, una sede o todas:

- **Promedio**, sobre 5.
- **Respuestas**: cuántas contestaron y qué porcentaje del total enviado representa.
- **Por estrellas**: cuántas dieron cada cantidad.
- Cada respuesta, de más nueva a más vieja, con su comentario, el cliente, el servicio, el
  profesional y el código de turno.

## API

| Método  | Ruta                                                            |                                                                    |
| ------- | --------------------------------------------------------------- | ------------------------------------------------------------------ |
| `GET`   | `/api/businesses/:id/surveys/settings`                          | `{ enabled, validHours }`                                          |
| `PATCH` | `/api/businesses/:id/surveys/settings`                          | Uno o ambos; `validHours` es 24, 48 o 168                          |
| `GET`   | `/api/businesses/:id/surveys?from=&to=&resourceId=&locationId=` | `{ summary, responses }`                                           |
| `GET`   | `/api/public/surveys/:code`                                     | Lo que muestra la página; 404 para link desconocido o no enviado   |
| `POST`  | `/api/public/surveys/:code`                                     | `{ rating, comment? }`; 409 `survey_answered`, 410 `survey_closed` |

Las rutas de administración son para los admins del comercio (y claves admin `ny_…`), no para
sus profesionales.
