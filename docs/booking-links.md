# Links de reserva y reglas de reserva

## Links de reserva

Un comercio tiene una página de reservas principal, `/<slug>` en
`{slug}.nyspero.com.ar` (o en su dominio propio). **Administración → Links de reserva**
permite agregar más entradas a la misma agenda, cada una en `/<slug>/<link>`, por ejemplo
`/la-esquina/clientes` y `/la-esquina/nuevas-consultas`. Cada link tiene:

- un **nombre**, que se muestra en la página y en la agenda junto a cada turno reservado por ahí;
- una **descripción**, arriba de sus servicios;
- los **servicios** que ofrece, en el orden elegido.

Los links no tienen disponibilidad propia: los horarios salen de los horarios y turnos de los
profesionales, sin importar desde qué página se reservó, así que una reserva por cualquier link
ocupa el horario en todas partes. No hay nada que sincronizar ni una segunda agenda.

Un servicio puede dejarse fuera de la página principal (**En tu página de reservas**, en el
servicio) y ofrecerse solo por los links que lo incluyen. Un link desactivado o borrado deja
de funcionar; los turnos ya reservados conservan su nombre.

Dónde aparece el nombre del link:

- la agenda (en el turno y en su detalle) y las apps del teléfono;
- Google Calendar, al comienzo del título del evento ("Nuevas consultas: Ana Pérez · Primer
  corte"), ver [google-calendar.md](google-calendar.md);
- mensajes y workflows, como `{{appointment.booking_link}}`;
- agentes de IA, como `booking_link` en el turno.

Para mostrar un link dentro de un sitio, usá su ruta con el script de embed:
`<div data-nyspero="la-esquina/nuevas-consultas"></div>` (ver [embed.md](embed.md)).

## Márgenes antes y después

Cada servicio puede dejar al profesional libre algunos minutos antes y después, para
prepararse o tomar notas. Nadie puede reservarlo en esos minutos, pero el turno conserva sus
horarios reales: en la página, en los mensajes y en Google Calendar.

Los márgenes se copian al turno al reservar, como el precio: cambiar el servicio después no
mueve ni libera nada ya reservado. Solo chocan con otros turnos, no con los horarios de
apertura, así que un servicio puede empezar justo al abrir.

## Máximo de turnos por día

**Horarios → Reservas online → Máximo de turnos por día** limita cuántos turnos toma cada
profesional por día desde la página pública (y desde agentes de IA). Cada profesional puede
tener su propio límite. Una sede sin profesionales usa el del comercio. El equipo igual puede
cargar por encima del límite desde la agenda, como con el aviso mínimo.

## Mostrar menos horarios

**Horarios → Reservas online → Mostrar menos horarios** oculta una parte de los horarios
libres en la página (hasta 90 %), para que la agenda no parezca vacía. Los mismos horarios se
ocultan para una fecha en cada carga, un día con horarios libres siempre conserva al menos
uno, y los horarios ocultos tampoco se pueden reservar por la API. Los agentes de IA que
reservan para clientes ven los mismos horarios que la página; el equipo ve todo en la agenda.
