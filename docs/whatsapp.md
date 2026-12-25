# Mensajes de WhatsApp

Un workflow puede mensajear al cliente de un turno por WhatsApp: un recordatorio el día antes
o una confirmación al reservar. Nyspero ofrece dos caminos:

- **`wa.me` (canal por defecto, sin costo por mensaje)**: genera un enlace prellenado con el
  nombre del comercio, el servicio, la fecha y hora y el host activo del tenant
  (`{slug}.nyspero.com.ar` o dominio propio). El cliente abre WhatsApp y envía el mensaje;
  el enlace queda registrado en `deliveries`. No requiere aprobación de plantillas ni cuenta
  de Meta.
- **WhatsApp Cloud API** (opcional): envío automático desde el servidor, para comercios que
  conectan su propio número de Meta y quieren mensajes automáticos pagos.

## Canal `wa.me` por defecto

Cuando el comercio no conectó Cloud API, los pasos de WhatsApp de un workflow entregan un
enlace `https://wa.me/5491123456789?text=...` con el número del comercio y el texto ya
armado en español `es-AR`, con el código del turno y el link de la página activa del comercio.
Ese enlace se muestra en el historial de entregas y se puede copiar o abrir para completar el
envío desde el teléfono del comercio. No hay costo por mensaje de Nyspero y no se necesitan
plantillas aprobadas.

## WhatsApp Cloud API (opcional)

Si el comercio quiere envío automático, los mensajes salen desde
[WhatsApp Cloud API](https://developers.facebook.com/docs/whatsapp/cloud-api), directo desde
tu servidor, sin servicio intermedio.

### Quién lo configura

WhatsApp pertenece a quien corre la instalación, no a un solo comercio: se configura en
**Canales**, en el menú de cuenta, y todos los comercios envían por ahí. Hay dos formas:

- **Un número en el panel**: pegá los datos de tu app en **Canales → WhatsApp**. Cuando
  WhatsApp acepta las credenciales, los mensajes salen de ese número.
- **Un número en el entorno**: definilo en `.env` y se usa desde el primer día. Un número
  conectado en el panel toma el control y, al quitarlo, se vuelve al del entorno.

Los datos guardados solo toman efecto después de **Guardar y conectar**, que verifica las
credenciales con WhatsApp, así que un token equivocado nunca detiene los mensajes que ya
estaban saliendo.

### Conectar un número

En [Meta for Developers](https://developers.facebook.com/apps), con una app que tenga el caso
de uso de WhatsApp y un número registrado, necesitás:

| Campo                        | Dónde está                                                                                                                                                                |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phone number ID              | WhatsApp → API setup, o la página del número en WhatsApp Manager                                                                                                          |
| WhatsApp Business Account ID | La misma página. Hace falta para listar y crear plantillas                                                                                                                |
| Permanent access token       | Business settings → System users. Dale `whatsapp_business_messaging` y `whatsapp_business_management`, y acceso a la app, la cuenta de WhatsApp y la cuenta de mensajería |
| App secret                   | App settings → Basic                                                                                                                                                      |

El token y el app secret se guardan cifrados con `SECRET` y nunca vuelven al navegador. Si
cambiás `SECRET` dejan de poder leerse y hay que pegarlos de nuevo.

### Webhook

Enviar funciona sin él. Con él, el historial del workflow muestra si cada mensaje fue
entregado o leído, y por qué falló uno que WhatsApp no pudo entregar.

**Canales → WhatsApp** muestra la URL de callback y el verify token del número conectado.
Pegalos en la app, bajo WhatsApp → Configuración, y suscribí el campo `messages`. Cada llamada
se valida contra el app secret y se ignora todo lo que sea de otro número. Meta solo envía
eventos reales cuando la app está publicada.

El número del entorno tiene su propia dirección, `/api/public/whatsapp/webhook`, con el
`WHATSAPP_VERIFY_TOKEN` que elijas.

### Plantillas

WhatsApp solo entrega un mensaje iniciado por el comercio si usa una plantilla aprobada. Un
paso elige una y rellena cada variable con datos del turno, usando los mismos placeholders que
los webhooks (`{{customer.first_name}}`). Sirven tanto variables nombradas como numeradas,
mientras estén solas en el texto.

**Crear plantillas de turnos** en **Canales → WhatsApp** envía a revisión una confirmación, un
recordatorio, un aviso de reprogramación, uno de cancelación y una encuesta (`encuesta_cita`,
con el link de [surveys.md](surveys.md)), en español e inglés. Las plantillas que la cuenta ya
tiene se respetan, así que volver a presionar solo agrega las nuevas. La aprobación suele
tardar minutos. En un número del entorno las plantillas se gestionan fuera del panel.

Los valores vacíos se envían como `-`, porque WhatsApp los rechaza, y los saltos de línea se
convierten en espacios.

## Pruebas

Una prueba en un workflow solo va a un turno real que elijas, nunca a datos de ejemplo: el
mensaje es real y ese número de ejemplo podría ser de alguien. Para probar la cuenta sin un
turno, usá **Enviar prueba** en **Canales → WhatsApp**, o probá el paso `wa.me` con datos de
ejemplo.

## Cómo se envía

Los mensajes pasan por la misma cola e historial que los webhooks. Los límites y fallos
temporarios de WhatsApp se reintentan a los 1, 5 y 30 minutos. Lo que no se arregla
reintentando, como una plantilla inexistente o un número que no usa WhatsApp, falla de una vez.
Un cliente sin teléfono o una instalación sin número conectado aparece como fallido con el
motivo.

## Configuración

Definí estas variables en `.env` para un número del entorno:

| Variable                   | Qué es                                                                                                                  |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `WHATSAPP_PHONE_NUMBER_ID` | ID del número. Junto con el token, habilita este número                                                                 |
| `WHATSAPP_ACCESS_TOKEN`    | Token permanente                                                                                                        |
| `WHATSAPP_WABA_ID`         | WhatsApp Business Account ID, para listar sus plantillas                                                                |
| `WHATSAPP_APP_SECRET`      | App secret, para validar las llamadas del webhook                                                                       |
| `WHATSAPP_VERIFY_TOKEN`    | Texto cualquiera que elijas, para pegar en la app junto a la URL de callback                                            |
| `WHATSAPP_CALLBACK_TAG`    | Opcional. Se envía con cada mensaje y vuelve en las actualizaciones, para distinguir instalaciones que comparten número |
