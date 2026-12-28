# WhatsApp por negocio (BYO WABA)

Esta guía explica cómo conectar **WhatsApp Cloud API** con el número propio de cada comercio en
Nyspero, qué cuesta en Argentina y cómo conviven los avisos por WhatsApp con el correo
electrónico.

Con F9 cambian tres reglas:

1. **El teléfono de WhatsApp es obligatorio en toda reserva.** Nunca puede quedar opcional ni
   oculto, porque es el canal de avisos del turno.
2. **Cada comercio conecta su propia cuenta WhatsApp Business (WABA) y su propio número**, con
   plantillas aprobadas, webhook y costos a cargo del negocio. Nyspero no comparte un número
   entre comercios.
3. **Las campañas salen solo por WhatsApp** (`wa.me` o Cloud API). El canal `email` se retiró de
   campañas: Resend queda reservado para usos formales.

## Teléfono obligatorio en reservas

- `bookingFormSchema.phone` es fijo `"required"` y `DEFAULT_BOOKING_FORM` ya viene con ese
  valor. La migración `0050_whatsapp_por_negocio.sql` normalizó los `booking_form` existentes
  que tenían `phone` en `optional` o `hidden`.
- Aun si una base antigua conservara `phone: "hidden"`, `bookingDetailsSchema` valida el
  teléfono de forma incondicional: una reserva sin número válido se rechaza. El número se
  guarda normalizado a E.164 (`+541123456789`).
- El **email del cliente pasa a ser opcional** y sigue la regla del formulario
  (`required`, `optional` u `hidden`). Se usa para comprobantes y comunicaciones formales,
  no para avisos cotidianos de turnos.
- Tanto `wa.me` como Cloud API necesitan el teléfono del destinatario; un cliente sin teléfono
  no entra en una campaña.

## Alta de WhatsApp Cloud API por negocio

Cada comercio hace su propia alta. El token y el app secret se guardan cifrados con `SECRET`
del servidor y nunca vuelven al navegador. Si `SECRET` cambia, hay que volver a pegarlos.

### 1. Business Portfolio y verificación

En [Meta Business Suite](https://business.facebook.com) creá o usá el **Business Portfolio**
(cuenta de negocio) del comercio, verificá el dominio propio y agregá a las personas que van a
administrar la cuenta con el rol correspondiente. La WABA, el número y la facturación quedan
dentro de ese portfolio: no los comparte con otros negocios.

### 2. WhatsApp Business Account (WABA) y número propio

Dentro del portfolio creá una **WhatsApp Business Account** (o seleccioná una existente que
pertenezca a ese comercio) y agregá un **número de teléfono propio**:

- Usá una línea que no esté registrada en la app de WhatsApp Business de un celular ni en otra
  WABA; si ya está en otra cuenta, primero hay que migrarla o liberarla desde WhatsApp Manager.
- Verificá el número por SMS o llamada, definí el nombre visible del negocio y activá la
  verificación en dos pasos.
- Asociá un método de pago de la cuenta de facturación del portfolio: Meta cobra los mensajes
  a la cuenta del negocio, no a Nyspero.

### 3. App en Meta for Developers

En [Meta for Developers](https://developers.facebook.com/apps) creá una app con el caso de uso
**WhatsApp**, vinculá la app a la WABA del comercio y agregá el producto WhatsApp. Anotá el
`App secret` (App settings → Basic), que se usa para validar la firma del webhook.

### 4. System User y token permanente

En Business settings → **System users** creá un System User para la integración (rol Admin, o
Employee con acceso a los recursos necesarios) y generá un **token de acceso permanente**
seleccionando la app, la WABA y el número de teléfono. Permisos mínimos:

- `whatsapp_business_messaging`: enviar mensajes y recibir actualizaciones.
- `whatsapp_business_management`: gestionar plantillas y consultar la WABA.
- `business_management`: acceso a la cuenta de negocio, si Meta lo solicita al crear el token.

Copiá el token en el momento: Meta no lo vuelve a mostrar. Rotarlo implica pegar el nuevo en
Nyspero. Si se revoca, los envíos fallan hasta que se actualice.

### 5. Conectar el número en Nyspero

En **Configuración → Integraciones → WhatsApp Cloud API (por negocio)** cargá:

| Dato                    | Dónde se obtiene                                     |
| ----------------------- | ---------------------------------------------------- |
| Phone Number ID         | WhatsApp Manager → Teléfonos, o WhatsApp → API setup |
| WABA ID                 | WhatsApp Manager → Cuenta de WhatsApp Business       |
| Access Token permanente | System users → Generate token (del paso anterior)    |

Presioná **Verificar y conectar**: Nyspero consulta el número a la Graph API y solo lo marca
como activo si las credenciales responden. Quedan guardados `phoneNumberId`, `wabaId`, el
token cifrado, el número y el nombre que devolvió Meta.

El panel muestra además la **URL del webhook** y el **verify token** propios de esa conexión.

### 6. Plantillas aprobadas `es_AR`

WhatsApp no permite iniciar una conversación con texto libre: todo mensaje iniciado por el
comercio debe usar una **plantilla aprobada** de su WABA. Las plantillas no se comparten entre
negocios.

- Nyspero ofrece plantillas listas para turnos (`confirmacion_cita`,
  `recordatorio_cita`, `cita_reprogramada`, `cita_cancelada`, `encuesta_cita`) y un botón
  para enviarlas a revisión en español `es_AR` e inglés. La revisión suele tardar minutos.
- Los avisos de turno son de categoría **Utility** (utilidad): confirmaciones, recordatorios y
  cambios sobre un turno que el cliente ya reservó. Las promociones y campañas comerciales son
  **Marketing** y requieren aprobación y consentimiento previo del destinatario.
- El idioma por defecto de las campañas es `es_AR`; al enviar, Nyspero usa el código de idioma
  aprobado en la plantilla (`es` o `en`, según corresponda).
- Las variables se rellenan con datos del turno, del cliente y del negocio (nombre, fecha, hora,
  servicio, código de reserva, dirección, teléfono). No se envía ningún `{{` sin reemplazar.
- Si la plantilla no existe o no está `APPROVED`, la campaña no se crea o la entrega queda
  marcada como fallida con el motivo, sin enviar nada.

### 7. Webhook

En la app de Meta, bajo WhatsApp → Configuración, pegá la URL de callback y el verify token que
muestra la integración del negocio y suscribí el campo `messages` (y, si querés controlar
cambios de estado de plantillas, `message_template_status_update`). La app debe estar publicada
para recibir eventos reales.

- Cada llamada se valida con la firma `X-Hub-Signature-256` contra el App secret y se descarta
  todo lo que no pertenezca al número conectado.
- El webhook actualiza el estado de las entregas (`sent`, `delivered`, `read`, `failed`) y
  los errores de Meta.
- Si llegan instrucciones de baja o reactivación (`STOP`, `BAJA`, `START`, `ALTA`), Nyspero
  actualiza `customers.opt_out_messages` del negocio correspondiente.
- Las entregas de campañas también se consultan en **Configuración → Mensajes → Historial**,
  donde se registran `message_id`, estado, fecha y error.

### 8. Aislamiento por negocio

`whatsapp_connections.business_id` vincula cada conexión a un solo comercio (índice único).
`findConnection(businessId)` y `sender(businessId)` resuelven siempre el número del negocio
activo, de modo que dos comercios nunca mezclan WABA, token ni plantillas. La conexión legacy
de instalación (`business_id = null`) solo se usa como respaldo cuando el comercio no tiene una
propia. Los costos de cada número los paga el negocio dueño de esa WABA.

## Tarifas vigentes de Meta para Argentina

Valores de **lista vigentes desde el 1 de octubre de 2026** según la
[tabla oficial de precios de Meta](https://developers.facebook.com/docs/whatsapp/pricing),
consultada en diciembre de 2026. Aplican a mensajes **entregados** a destinatarios con prefijo
`+54` y están **antes de impuestos**: IVA, ganancias, retenciones u otros tributos que
correspondan según la facturación de la cuenta no están incluidos.

| Categoría          | USD por mensaje entregado | ARS (tabla en pesos) | Cuándo se cobra                                                                                                    |
| ------------------ | ------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Utilidad (utility) | US$ 0,026                 | ARS 37,6798          | Confirmaciones, recordatorios y avisos de turno. Se cobra incluso dentro de la ventana de 24 h desde el 1/10/2026. |
| Marketing          | US$ 0,0618                | ARS 89,5620          | Promociones, novedades y campañas comerciales con plantilla aprobada.                                              |
| Autenticación      | US$ 0,026                 | ARS 37,6798          | Códigos de verificación.                                                                                           |
| Servicio (service) | US$ 0,026                 | ARS 37,6798          | Respuestas libres dentro de la ventana de 24 h, desde la respuesta 1.001 del mes.                                  |

Reglas de facturación:

- **1.000 respuestas de servicio gratis por mes y por número de teléfono.** No se acumulan: lo
  que no se usa en un mes no pasa al siguiente; a partir de la 1.001 se cobra US$ 0,026.
- Meta cobra **solo mensajes entregados** de la empresa al cliente. Los mensajes que el cliente
  envía al negocio no se cobran.
- La tarifa se define por el **país del número del destinatario** (`+54`), no por dónde esté
  radicada la empresa.
- Utility y autenticación tienen descuentos por volumen en tramos altos (por ejemplo, utility
  baja a US$ 0,0247 desde el mensaje 100.001 mensual en la tabla en dólares). Marketing y
  servicio no tienen tramos por volumen.
- Desde el 1 de octubre de 2026 Meta volvió a cobrar los mensajes de servicio y los de utilidad
  enviados dentro de la ventana de atención de 24 horas; a cambio otorga las 1.000 respuestas
  gratis mensuales por número.
- Nyspero no agrega recargo sobre las tarifas de Meta: la facturación la hace Meta directamente
  a la cuenta del comercio. Conviene revisar la tabla oficial antes de presupuestar campañas
  grandes, porque Meta puede actualizarla.

## `wa.me` vs WhatsApp Cloud API

|                 | `wa.me` (por defecto)                                                                         | WhatsApp Cloud API                                               |
| --------------- | --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Envío           | Nyspero genera un link prellenado; el cliente o el comercio completan el envío desde WhatsApp | Envío automático desde el servidor por la Graph API              |
| Cuenta de Meta  | No hace falta                                                                                 | WABA propia, número verificado, System User y token permanente   |
| Plantillas      | No requiere aprobación                                                                        | Requiere plantillas aprobadas en la WABA del negocio             |
| Costo           | Sin costo por mensaje de Meta                                                                 | Tarifa Meta Argentina por mensaje entregado, a cargo del negocio |
| Estados y baja  | No hay confirmación automática de entrega ni lectura                                          | Webhook con estados y comandos de baja/opt-in                    |
| Cuándo conviene | Comercio que quiere avisos sin configurar Meta ni pagar por mensaje                           | Comercio que necesita envío automático, trazabilidad y volumen   |

En ambos casos las entregas respetan la deduplicación (`msg:{campaign_id}:{customer_id}`, un
solo mensaje por cliente y campaña, con el último turno del segmento) y el texto incluye una
línea de baja.

## Campañas, baja y opt-out

En **Configuración → Mensajes** solo los administradores del comercio pueden crear, programar o
cancelar campañas. El segmento cruza turnos y clientes del negocio por servicio, rango de
fechas y estado del turno, y se revisa en la vista previa antes de crear.

- Canales disponibles: **`wa.me`** (link prellenado, estado `ready`, sin envío automático) y
  **WhatsApp API** (plantilla aprobada, envío automático, `message_id` y estado registrados).
- Si el negocio no conectó Cloud API, una campaña `whatsapp` se rechaza con
  `whatsapp_not_connected`.
- **`customers.opt_out_messages = true` excluye al destinatario sin excepciones**: no aparece en
  la vista previa, no se crea entrega para él y, si se da de baja antes del envío, el sweeper
  marca la entrega como `skipped` con motivo `opt_out` y no llama a la API.
- El opt-out se puede gestionar desde **Mensajes → Bajas** o por webhook cuando el cliente
  responde `STOP` / `BAJA`; se reactiva con `START` / `ALTA` o desde el panel.
- Además de las reglas de Meta, los mensajes comerciales deben respetar la Ley 25.326 de
  Protección de Datos Personales: enviar solo a clientes que dieron consentimiento, no comprar
  listas ni difundir fuera de horarios razonables.

## Email solo para usos formales

El correo electrónico ya no es canal de campañas ni de avisos cotidianos de turnos. **Resend**
(y SMTP, según [email.md](email.md)) queda para usos formales y transaccionales:

- recibos y comprobantes de pago,
- reseteo de contraseña y accesos,
- avisos legales, de cuenta y de la plataforma.

El email del cliente sigue siendo opcional al reservar; si el comercio necesita enviar un
comprobante, puede pedirlo por separado o usarlo en el perfil del cliente. Para confirmaciones,
recordatorios y difusiones, el canal es WhatsApp (`wa.me` o Cloud API).

## Referencias

- [Precios de WhatsApp Business Platform, Meta for Developers](https://developers.facebook.com/docs/whatsapp/pricing)
- [WhatsApp Cloud API, Meta for Developers](https://developers.facebook.com/docs/whatsapp/cloud-api)
- [Gestión de plantillas de mensajes, Meta](https://developers.facebook.com/docs/whatsapp/cloud-api/templates)
- [Documentación local de workflows](whatsapp.md) y [mensajes a clientes](mensajes-a-clientes.md)
