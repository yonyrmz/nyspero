import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.ts";

describe("EMAIL_FROM", () => {
  it("acepta nombre visible y deja solo la dirección para Resend", () => {
    const config = loadConfig({
      EMAIL_FROM: "Nyspero <hola@nyspero.com.ar>",
      RESEND_API_KEY: "re_test_key",
    });
    expect(config.emailFrom).toBe("hola@nyspero.com.ar");
  });

  it("conserva una dirección simple y usa el default si falta", () => {
    expect(loadConfig({ EMAIL_FROM: "hola@nyspero.com.ar" }).emailFrom).toBe("hola@nyspero.com.ar");
    expect(loadConfig({}).emailFrom).toBe("nyspero@send.nyspero.com.ar");
  });
});
