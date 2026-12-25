# La página de reservas en tu propio sitio

Un comercio que ya tiene sitio web puede tomar turnos ahí, sin mandar a los clientes a otra
página. **Configuración → Página de reservas → Compartir tu página → Agregar a tu sitio**
escribe el código listo para copiar para cada comercio; pegalo donde quieras. En WordPress va
en un bloque "HTML personalizado"; en Wix, Squarespace o Shopify, en su elemento "Embed code".

## Dentro de la página

```html
<div data-nyspero="la-esquina"></div>
<script src="https://la-esquina.nyspero.com.ar/embed.js" async></script>
```

Los pasos de reserva aparecen donde está el `div`, tan anchos como el espacio disponible (hasta
768 px). El frame crece y achica en cada paso, así que no hay scrollbar interna, y cada paso
nuevo vuelve al principio. El logo, la portada y la descripción del comercio se omiten: el
sitio que lo rodea ya muestra quién es.

## Botón flotante

```html
<div data-nyspero="la-esquina" data-mode="button" data-label="Reservar turno" data-color="#0f766e"></div>
<script src="https://la-esquina.nyspero.com.ar/embed.js" async></script>
```

Un botón abajo a la derecha que abre la página de reservas sobre el sitio; en el teléfono
ocupa toda la pantalla. `data-label` y `data-color` (color `#rrggbb`) son opcionales. Escape,
la × o un clic afuera lo cierran.

Uno de los links de reserva del comercio va igual, con su ruta:
`data-nyspero="la-esquina/nuevas-consultas"` (ver [booking-links.md](booking-links.md)).

Varios elementos `data-nyspero`, de varios comercios, pueden compartir un mismo `embed.js`.
Los sitios que agregan contenido después de cargar (SPAs) pueden llamar
`window.Nyspero.mount()` una vez que el elemento esté en la página.

Los eventos que la página emite al sitio anfitrión son `nyspero:height`, `nyspero:step` y
`nyspero:close`; el script solo acepta mensajes del origen de la instalación y de sus
propios frames.

## Sin script

Algunos constructores de sitios solo aceptan un iframe:

```html
<iframe src="https://la-esquina.nyspero.com.ar?embed=1" title="Reservar turno"
  style="width:100%;height:760px;border:0" loading="lazy"></iframe>
```

El alto es fijo: subilo si aparece una barra de desplazamiento.

## Para tener en cuenta

- Nyspero debe servirse por HTTPS cuando el sitio lo hace: los navegadores bloquean una
  página `http://` dentro de una `https://`.
- Solo las páginas públicas abiertas con `?embed` pueden incrustarse en otros sitios. El panel
  y el login rechazan ser enmarcados, para que nadie pueda hacer clic por un usuario logueado
  desde una página ajena.
- Los turnos tomados ahí son iguales a los de la página de reservas: mismas reglas, misma
  protección contra reservas falsas y mismos workflows.
