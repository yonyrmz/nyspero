# Apps del teléfono

Nyspero tiene dos apps nativas para quienes administran un comercio: el propietario, los
admins y el equipo. Una es para iPhone (SwiftUI), otra para Android (Kotlin y Jetpack Compose).
Cubren el día a día del comercio: agenda, carga y reprogramación de turnos, cobro, clientes y
ventas del día. La configuración inicial queda en el panel web, que las apps abren desde
**Más**. Los clientes siguen reservando desde la página pública; las apps no son para ellos.

Ambas apps hablan con tu propio servidor usando la misma API del panel web. No guardan datos
propios ni envían nada a otro lado: sin analytics ni trackers.

## Qué ve cada persona

| Pestaña  | Admins                                                                                                                                                  | Profesionales                                                   |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Agenda   | Turnos de todos los profesionales; el filtro permite achicar a un profesional o una sede. Cargar, mover, cancelar, marcar no-show, tomar seña y cobrar. | Sus propios turnos. Cargan con ellos mismos y mueven los suyos. |
| Clientes | Buscar, historial, crear y editar.                                                                                                                      | Solo al cargar un turno.                                        |
| Ventas   | Ventas y señas del día, totales por medio de pago, anular, venta en mostrador.                                                                          | —                                                               |
| Más      | Link de reservas y su QR, reportes, acceso directo al panel web y su cuenta.                                                                            | Link de reservas y su cuenta.                                   |

El servidor decide qué puede hacer cada rol. Las apps solo ocultan lo que el servidor
rechazaría.

Todo lo demás se hace en el panel web: horarios, cierres y feriados, servicios, equipo y
permisos, caja, inventario, tarjetas de regalo, datos del comercio y reglas de reserva, y
eliminar o fusionar clientes.

## Iniciar sesión

La primera pantalla pide la dirección del servidor, por ejemplo
`la-esquina.nyspero.com.ar`. La app agrega `https://` y verifica `/api/health`. Después pide
email y contraseña de una cuenta de ese servidor. HTTP plano solo se acepta en direcciones
locales, para probar las apps contra un servidor de desarrollo.

Las apps inician sesión con `POST /api/mobile/sign-in` y guardan el token en el almacenamiento
seguro del teléfono: Keychain en iPhone, archivo cifrado con clave de hardware en Android.
Cada pedido lo envía como `Authorization: Bearer <token>`. Al salir llaman a
`POST /api/mobile/sign-out`, que cierra la sesión también en el servidor. Si el servidor
responde `401`, la app vuelve a la pantalla de login y explica el motivo.

El servidor no necesita nada extra: las rutas ya vienen en cada instalación.

## Notificaciones

Una campana en la agenda lista turnos cargados, movidos y cancelados, y cuenta los no leídos;
el ícono de la app muestra el mismo número. Un build con credenciales push propias también
puede recibirlos como notificaciones push, con un interruptor en **Mi cuenta** para
desactivarlas en ese teléfono. Ver [push-notifications.md](push-notifications.md).

## Compilarlas

Cada app tiene su propio README con los detalles:

- iPhone: [apps/ios/README.md](../apps/ios/README.md). Necesita Xcode 16 y
  [XcodeGen](https://github.com/yonaskolb/XcodeGen).
- Android: [apps/android/README.md](../apps/android/README.md). Necesita Android Studio con
  Android 16 SDK (API 36).

Para probarlas contra un servidor de desarrollo en tu computadora, arrancá `npm run dev` y
escribí la dirección de la API en la primera pantalla: `localhost:4100` desde el simulador de
iOS, `10.0.2.2:4100` desde el emulador de Android.

## Publicarlas con tu propia marca

El código trae una identidad neutra de ejemplo. Para publicarlas bajo tu nombre, reemplazá
los archivos de identidad, los íconos y la firma. Nada del código necesita cambiar. Cada app
lista todos los valores en su `WHITELABEL.md`:

- iPhone: [apps/ios/WHITELABEL.md](../apps/ios/WHITELABEL.md), con `Brand/Brand.xcconfig`.
- Android: [apps/android/WHITELABEL.md](../apps/android/WHITELABEL.md), con
  `brand/brand.properties` y `brand/res`.

Ahí también se puede incluir un servidor precargado, para que la gente solo escriba email y
contraseña.
