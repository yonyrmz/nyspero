# Mensajes de texto (SMS)

Un workflow puede enviar un SMS al cliente del turno: una confirmación al reservar, un
recordatorio el día antes. Los SMS salen de tu servidor hacia [Twilio](https://www.twilio.com),
que los entrega a la operadora del cliente. Es una integración opcional: Nyspero usa `wa.me` y
Resend como canales por defecto.

## Quién lo configura

Los SMS pertenecen a quien corre la instalación, no a un solo comercio: se configuran en
**Canales**, en el menú de cuenta, y todos los comercios envían por ahí. Hay dos formas:

- **Una cuenta en el panel**: en **Canales → SMS** pegás los datos de tu cuenta de Twilio.
  Cuando Twilio los acepta, los SMS salen de esa cuenta y podés reformular cada mensaje en
  el workflow.
- **Una cuenta en el entorno**: la definís en `.env` y se usa desde el primer día; solo envía
  los textos listos, como con el email. Una cuenta conectada en el panel toma el control y, al
  quitarla, se vuelve a la del entorno.

## Lo que necesitás de Twilio

1. **Account SID**, que empieza con `AC`, de **Account → API keys & tokens**.
2. **Una API key**, de la misma página: **Create API key**, de tipo _Standard_. Copiá su SID,
   que empieza con `SK`, y su secreto, que Twilio muestra una sola vez. Una clave propia se
   puede revocar sin tocar nada más de la cuenta.
3. **Desde qué número salen**: uno de los números de la cuenta habilitado para SMS, con código
   de país (por ejemplo `+5491123456789` si es argentino), o un messaging service (`MG…`).
4. **Los países a los que enviás**, habilitados en **Messaging → Settings → Geo permissions**.
   Habilitá solo los de tus clientes: la página de reservas es pública y cada país habilitado
   es uno donde alguien podría hacerte pagar por SMS.

Cada país tiene sus reglas. Algunos cambian el remitente por un código corto propio. Los
lineamientos de Twilio por país indican cuáles aplican.

El secreto de la clave se guarda cifrado con el `SECRET` de la instalación y nunca vuelve al
navegador. Si cambiás `SECRET`, deja de poder leerse y hay que pegarlo de nuevo.

## Los mensajes

**Enviar SMS** en un workflow tiene cuatro textos listos: confirmación, recordatorio, aviso de
reprogramación y aviso de cancelación, en español `es-AR` e inglés, cada uno con el código del
turno. Usan los mismos placeholders que los webhooks (`{{customer.first_name}}`).

Un SMS se cobra por tramo: 160 caracteres planos, o 70 si algún carácter requiere el alfabeto
más ancho. Antes de enviarlo, las letras que no puede transportar directamente se cambian por
parecidas (`ó` → `o`), para que un acento no duplique el costo. El editor cuenta los tramos
mientras escribís.

## Qué pasó y cuánto costó

Cada SMS lleva una dirección donde Twilio informa su estado, y el historial del workflow
muestra si llegó. Cuando Twilio avisa, Nyspero lo consulta en vez de confiar ciegamente en el
aviso, y guarda lo que cobró en la moneda de la cuenta.

El aviso necesita que la instalación sea alcanzable desde internet en `APP_URL`. Si no, y
cuando el precio llega después del último aviso, el servidor consulta a Twilio cada unos
minutos, hasta un día después del envío.

## Pruebas

Una prueba en un workflow solo va a un turno real que elijas, nunca a datos de ejemplo: el
SMS es real y ese número de ejemplo podría ser de alguien. Para probar la cuenta sin un turno,
usá **Probar el SMS** en **Canales → SMS**.

## Cómo se envía

Los SMS pasan por la misma cola e historial que los webhooks. Los fallos pasajeros se reintentan
a los 1, 5 y 30 minutos. Un rechazo de Twilio, como un número que no es teléfono o un país no
habilitado, falla de inmediato con el motivo. Un cliente sin teléfono o una instalación sin
cuenta conectada también aparece como fallido.

## Configuración

Definí estas variables en `.env`:

| Variable                | Qué es                                                          |
| ----------------------- | --------------------------------------------------------------- |
| `TWILIO_ACCOUNT_SID`    | La cuenta, `AC…`. Con las tres siguientes habilita esta cuenta  |
| `TWILIO_API_KEY_SID`    | La API key, `SK…`                                               |
| `TWILIO_API_KEY_SECRET` | El secreto de la API key                                        |
| `TWILIO_FROM_NUMBER`    | Número de salida con código de país, o messaging service, `MG…` |
