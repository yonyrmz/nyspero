# Mensajes de email

Un workflow puede enviar un email al cliente del turno: una confirmación al reservar, un
recordatorio el día antes. Nyspero usa **Resend** como proveedor por defecto para email
transaccional (`EMAIL_FROM=nyspero@send.nyspero.com.ar`, dominio `send.nyspero.com.ar` con SPF
y DKIM configurados) y también admite cualquier proveedor SMTP.

## Quién lo configura

El email pertenece a quien corre la instalación, no a un solo comercio: se configura en
**Canales**, en el menú de cuenta, y todos los comercios envían por ahí. Hay dos formas:

- **Una cuenta en el panel**: en **Canales → Email** elegís el proveedor y pegás los datos.
  Cuando el servidor acepta el login, los emails salen de esa cuenta y podés reformular cada
  mensaje en el workflow.
- **Una cuenta en el entorno**: la definís en `.env` (por ejemplo `RESEND_API_KEY` o las
  variables SMTP) y se usa desde el primer día. Una cuenta conectada en el panel toma el
  control y, al quitarla, se vuelve a la del entorno.

Los emails llevan el nombre del comercio como remitente y las respuestas van al email del
comercio.

La misma cuenta envía el link para establecer una nueva contraseña cuando alguien usa
**¿Olvidaste tu contraseña?** en la pantalla de login. Sin cuenta de email no hay link y la
pantalla indica a quién pedir ayuda (ver [self-hosting.md](self-hosting.md#contraseñas-olvidadas)).

## Proveedores

Elegir un proveedor completa el servidor y, para los que usan usuario fijo, también el usuario.
Elegí **Otro** para cualquier otro servidor. La dirección de envío debe estar en un dominio
verificado ante el proveedor (en Nyspero, `send.nyspero.com.ar`), si no rechaza el email o
cae en spam.

Solo se aceptan servidores públicos en puertos de correo (465, 587, 2465 y 2587), con conexión
cifrada. La contraseña o API key se guarda cifrada con el `SECRET` de la instalación y nunca
vuelve al navegador. Si cambiás `SECRET`, deja de poder leerse y hay que pegarla de nuevo.

## Los mensajes

**Enviar email** en un workflow tiene cuatro textos listos: confirmación, recordatorio, aviso
de reprogramación y aviso de cancelación, en español `es-AR` e inglés. Usan los mismos
placeholders que los webhooks (`{{customer.first_name}}`). Una línea cuyos datos faltan se
omite, así que un email nunca dice "Dirección:" sin nada después.

## Pruebas

Una prueba en un workflow solo va a un turno real que elijas, nunca a datos de ejemplo: el
email es real y esa dirección de ejemplo podría ser de alguien. Para probar la cuenta sin un
turno, usá **Probar el email** en **Canales → Email**.

## Cómo se envía

Los emails pasan por la misma cola e historial que los webhooks. Los fallos pasajeros se
reintentan a los 1, 5 y 30 minutos. Un rechazo definitivo del servidor falla de una vez. Un
cliente sin email o una instalación sin cuenta conectada aparece como fallido con el motivo.

## Configuración

Definí estas variables en `.env`:

| Variable         | Qué es                                                    |
| ---------------- | --------------------------------------------------------- |
| `RESEND_API_KEY` | Clave de Resend para email transaccional                  |
| `EMAIL_FROM`     | Remitente, por ejemplo `nyspero@send.nyspero.com.ar`      |
| `SMTP_HOST`      | Servidor. Con los tres siguientes habilita la cuenta SMTP |
| `SMTP_USER`      | Usuario                                                   |
| `SMTP_PASSWORD`  | Contraseña o API key                                      |
| `SMTP_PORT`      | Puerto; 587 si no se indica lo contrario                  |
| `EMAIL_FOOTER`   | Opcional. Última línea agregada a cada email              |
