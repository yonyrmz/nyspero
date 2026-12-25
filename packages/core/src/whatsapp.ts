/**
 * WhatsApp only delivers messages a business starts through templates it has approved
 * beforehand, so these are the texts a business can ask for in one step. Each variable is
 * filled from the appointment's data when the message goes out.
 */
export const WHATSAPP_LANGUAGES = ["es", "en"] as const;
export type WhatsappLanguage = (typeof WHATSAPP_LANGUAGES)[number];

/** The appointment's data for each variable the ready-made templates use. */
export const WHATSAPP_VARIABLE_DATA: Record<string, string> = {
  customer_name: "{{customer.first_name}}",
  business_name: "{{business.name}}",
  appointment_date: "{{appointment.date_text}}",
  appointment_time: "{{appointment.time_text}}",
  booking_code: "{{appointment.code}}",
  business_address: "{{appointment.location_address}}",
  business_phone: "{{business.phone}}",
  survey_link: "{{appointment.survey_link}}",
};

/** What WhatsApp's reviewers see in place of each variable. */
export const WHATSAPP_VARIABLE_EXAMPLES: Record<WhatsappLanguage, Record<string, string>> = {
  es: {
    customer_name: "Ana",
    business_name: "Barbería Central",
    appointment_date: "jueves, 12 de noviembre",
    appointment_time: "10:00 a. m.",
    booking_code: "7K2M9P",
    business_address: "Av. Corrientes 1234, CABA",
    business_phone: "+541123456789",
    survey_link: "https://barberia-central.nyspero.com.ar/e/K7Q4XM2P",
  },
  en: {
    customer_name: "Ana",
    business_name: "Central Barbershop",
    appointment_date: "Thursday, November 12",
    appointment_time: "10:00 AM",
    booking_code: "7K2M9P",
    business_address: "10 Main Street",
    business_phone: "+13055550100",
    survey_link: "https://central-barbershop.nyspero.com.ar/e/K7Q4XM2P",
  },
};

export type WhatsappTemplateDefinition = {
  name: string;
  header: Record<WhatsappLanguage, string>;
  body: Record<WhatsappLanguage, string>;
};

const DETAILS = {
  es: "📅 Fecha: {{appointment_date}}\n🕙 Hora: {{appointment_time}}\n🔖 Código de reserva: {{booking_code}}",
  en: "📅 Date: {{appointment_date}}\n🕙 Time: {{appointment_time}}\n🔖 Booking code: {{booking_code}}",
};
const ADDRESS = {
  es: "📍 Dirección: {{business_address}}",
  en: "📍 Address: {{business_address}}",
};
/** WhatsApp refuses a template that starts or ends with a variable. */
const QUESTIONS = {
  es: "Dudas al {{business_phone}}, con gusto te atendemos.",
  en: "Questions? Call {{business_phone}}, we're happy to help.",
};

export const WHATSAPP_TEMPLATES: readonly WhatsappTemplateDefinition[] = [
  {
    name: "confirmacion_cita",
    header: { es: "Cita confirmada", en: "Appointment confirmed" },
    body: {
      es: `Hola {{customer_name}}, tu cita en {{business_name}} ya está agendada.\n\n${DETAILS.es}\n${ADDRESS.es}\n\n${QUESTIONS.es}`,
      en: `Hi {{customer_name}}, your appointment at {{business_name}} is booked.\n\n${DETAILS.en}\n${ADDRESS.en}\n\n${QUESTIONS.en}`,
    },
  },
  {
    name: "recordatorio_cita",
    header: { es: "Recordatorio de cita", en: "Appointment reminder" },
    body: {
      es: `Hola {{customer_name}}, te esperamos en {{business_name}}.\n\n${DETAILS.es}\n${ADDRESS.es}\n\n${QUESTIONS.es}`,
      en: `Hi {{customer_name}}, we're expecting you at {{business_name}}.\n\n${DETAILS.en}\n${ADDRESS.en}\n\n${QUESTIONS.en}`,
    },
  },
  {
    name: "cita_reprogramada",
    header: { es: "Tu cita cambió", en: "Your appointment changed" },
    body: {
      es: `Hola {{customer_name}}, tu cita en {{business_name}} tiene un nuevo horario.\n\n${DETAILS.es}\n${ADDRESS.es}\n\n${QUESTIONS.es}`,
      en: `Hi {{customer_name}}, your appointment at {{business_name}} has a new time.\n\n${DETAILS.en}\n${ADDRESS.en}\n\n${QUESTIONS.en}`,
    },
  },
  {
    name: "cita_cancelada",
    header: { es: "Cita cancelada", en: "Appointment cancelled" },
    body: {
      es: `Hola {{customer_name}}, tu cita en {{business_name}} fue cancelada.\n\n${DETAILS.es}\n\n${QUESTIONS.es}`,
      en: `Hi {{customer_name}}, your appointment at {{business_name}} was cancelled.\n\n${DETAILS.en}\n\n${QUESTIONS.en}`,
    },
  },
  {
    // For a flow that runs when an appointment ends: the link opens the 1–5 rating.
    name: "encuesta_cita",
    header: { es: "¿Cómo te fue?", en: "How was your visit?" },
    body: {
      es: "Hola {{customer_name}}, gracias por visitarnos en {{business_name}}.\n\n¿Cómo calificarías tu cita? Te toma unos segundos:\n{{survey_link}}\n\nTu opinión nos ayuda a mejorar.",
      en: "Hi {{customer_name}}, thanks for visiting {{business_name}}.\n\nHow would you rate your appointment? It takes a few seconds:\n{{survey_link}}\n\nYour feedback helps us get better.",
    },
  },
];

/** A template's variables in order of appearance: named, or "1", "2"… in older templates. */
export function whatsappVariableNames(body: string): string[] {
  const names = [...body.matchAll(/\{\{\s*([a-z0-9_]+)\s*\}\}/g)].map((match) => match[1] ?? "");
  return [...new Set(names)];
}

/** The components of a ready-made template, as WhatsApp's API takes them. */
export function whatsappTemplateComponents(
  template: WhatsappTemplateDefinition,
  language: WhatsappLanguage,
  footer?: string,
) {
  const examples = WHATSAPP_VARIABLE_EXAMPLES[language];
  return [
    { type: "HEADER", format: "TEXT", text: template.header[language] },
    {
      type: "BODY",
      text: template.body[language],
      example: {
        body_text_named_params: whatsappVariableNames(template.body[language]).map((name) => ({
          param_name: name,
          example: examples[name] ?? name,
        })),
      },
    },
    ...(footer ? [{ type: "FOOTER", text: footer }] : []),
  ];
}
