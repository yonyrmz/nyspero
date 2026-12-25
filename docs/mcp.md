# Conectar agentes de IA (MCP)

Cada comercio en Nyspero tiene su propio servidor [MCP](https://modelcontextprotocol.io), para
que un agente de IA responda preguntas y reserve turnos: un bot de WhatsApp, Claude, una
automatización o cualquier otro cliente MCP.

## Conexión

1. En el comercio, abrí **Configuración → Integraciones (MCP)** y creá una clave:
   - **Agente de reservas**, para bots que atienden a clientes.
   - **Administración**, para el asistente propio del comercio.
2. Copiá la clave: se muestra una sola vez y empieza con `ny_` (por ejemplo
   `ny_abc123...`). Solo se guarda su hash SHA-256.
3. En el cliente MCP, agregá un servidor Streamable HTTP:
   - URL: `https://{slug}.nyspero.com.ar/mcp` (o `https://tu-dominio.com.ar/mcp` si el
     comercio verificó dominio propio)
   - Header: `Authorization: Bearer ny_…`

Para clientes configurados con JSON (Claude Code, Cursor…), esa misma pantalla da un bloque
listo:

```json
{
  "mcpServers": {
    "la-esquina": {
      "type": "http",
      "url": "https://la-esquina.nyspero.com.ar/mcp",
      "headers": { "Authorization": "Bearer ny_…" }
    }
  }
}
```

Creá una clave por agente, para poder revocar cualquiera sin tocar los demás. Los turnos que
reserva un agente muestran "Agente de IA · <nombre de la clave>" en la agenda.

## Herramientas

Las fechas son `YYYY-MM-DD` y las horas `HH:MM`, en la zona horaria del comercio
(`America/Argentina/Buenos_Aires` por defecto). Los precios están en unidad principal de la
moneda del comercio (ARS).

| Herramienta                                                                                       |                       Agente de reservas                        |         Administración          |
| ------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------: | :-----------------------------: |
| `get_business_info`: contacto, sedes y horarios, cierres, feriados, reglas, requisitos de reserva |                                ✓                                |                ✓                |
| `list_services`, `list_professionals`                                                             |                                ✓                                |      ✓ (también inactivos)      |
| `find_available_times`, `find_next_available`                                                     |                      ✓ reglas de clientes                       |      ✓ reglas del comercio      |
| `book_appointment`                                                                                |                                ✓                                | ✓ (también clientes existentes) |
| `find_appointment`: por código de turno + teléfono o email                                        |                                ✓                                |                                 |
| `get_appointment`: por código de turno                                                            |                                                                 |                ✓                |
| `reschedule_appointment`, `cancel_appointment`                                                    | ✓ con código + teléfono o email, dentro del límite del comercio |                ✓                |
| `get_agenda`, `get_summary`                                                                       |                                                                 |                ✓                |
| `search_customers`, `get_customer`, `create_customer`, `update_customer`                          |                                                                 |                ✓                |
| `create_service`, `update_service`, `create_professional`, `update_professional`                  |                                                                 |                ✓                |
| `get_opening_hours`, `set_opening_hours`                                                          |                                                                 |                ✓                |
| `list_closures`, `add_closure`, `remove_closure`, `list_holidays`, `set_holiday`                  |                                                                 |                ✓                |
| `update_business_details`: nombre, descripción, teléfono, email, dirección                        |                                                                 |                ✓                |
| `update_booking_rules`                                                                            |                                                                 |                ✓                |

Un comercio con varias sedes necesita un `location_id` (de `get_business_info`) para buscar
horarios libres y reservar; los agentes deben preguntar al cliente qué sede quiere. Con una
sola sede puede omitirse. Las herramientas de horarios y cierres también aceptan
`location_id` opcional.

Qué tan cerca del turno el cliente puede moverlo o cancelarlo se configura en
**Horarios → Reservas online → Cambios del cliente** (2 horas por defecto, o "solo el
comercio").

## Límites y seguridad

- Cada clave `ny_…` funciona solo en el host de su propio comercio.
- Un agente de reservas nunca ve la lista de clientes ni los turnos de terceros: los cambios
  exigen el código de turno y el teléfono o email usados al reservar.
- Las claves saltan el puzzle antibot de la página (son confiables como el comercio), pero se
  aplican igual los límites por cliente y las reglas de reserva. Cada clave puede hacer 240
  pedidos por minuto.
- Los agentes no cobran: un turno que reservan queda confirmado sin pago, aunque el servicio
  pida seña en ARS con Mercado Pago ([docs/payments.md](docs/payments.md)).
- La misma clave `admin` sirve con la API HTTP de Nyspero bajo `/api/businesses/<id>/…`.
