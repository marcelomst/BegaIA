// @vitest-environment jsdom
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

vi.mock("@/lib/config/hotelConfig.client", () => ({
  fetchHotelConfig: vi.fn(),
}));
vi.mock("@/lib/i18n/getDictionary", () => ({
  getDictionary: vi.fn(async () => ({
    hotelEdit: {
      title: "Editar hotel",
      country: "País",
      city: "Ciudad",
      name: "Nombre",
      defaultLanguage: "Idioma",
      timezone: "Zona horaria",
      channelLabels: {},
      enabled: "Habilitado",
      automatic: "Automático",
      supervised: "Supervisado",
    },
  })),
}));

import EditHotelForm from "@/components/admin/EditHotelForm";
import { fetchHotelConfig } from "@/lib/config/hotelConfig.client";

describe("EditHotelForm assistant branding", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("conserva credenciales, envía solo sustituciones y limpia el formulario tras guardar", async () => {
    vi.mocked(fetchHotelConfig).mockResolvedValue({
      hotel: { hotelId: "A", hotelName: "Hotel A", defaultLanguage: "es", channelConfigs: {
        whatsapp: { provider: "twilio", twilioFrom: "+15555555555" },
        email: { credentialsStrategy: "ref" }, channelManager: {},
      } },
      credentialPresence: { whatsapp: { twilioAccountSid: true, twilioAuthToken: true, apiKey: true },
        email: { secretRef: true }, channelManager: { password: true, username: true } },
    });
    const save = vi.fn(async () => Response.json({ ok: true }));
    const onSaved = vi.fn();
    vi.stubGlobal("fetch", save);
    render(<EditHotelForm hotelId="A" onSaved={onSaved} />);
    fireEvent.change(await screen.findByDisplayValue("Hotel A"), { target: { value: "Nuevo" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar configuración" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    const payload = (i: number) => JSON.parse((save.mock.calls as any)[i][1].body).updates;
    expect(payload(0)).toEqual({ hotelName: "Nuevo" });
    expect(JSON.stringify(payload(0))).not.toContain("credentialPresence");
    fireEvent.click(screen.getByRole("button", { name: "Canales" }));
    for (const label of ["Twilio Auth Token", "Twilio Account SID (AC...)", "API key (legacy)", "Username", "Password"]) {
      expect(screen.getByPlaceholderText(label)).toHaveValue("");
    }
    expect(screen.queryByPlaceholderText("secretRef")).toBeNull();
    fireEvent.change(screen.getByPlaceholderText("Twilio Auth Token"), { target: { value: "PRIVATE-new" } });
    fireEvent.change(screen.getByPlaceholderText("Password"), { target: { value: "********" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar configuración" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(2));
    expect(payload(1).channelConfigs).toEqual({ whatsapp: { twilioAuthToken: "PRIVATE-new" } });
    expect(JSON.stringify(onSaved.mock.calls)).not.toContain("PRIVATE");
    expect(screen.getByPlaceholderText("Twilio Auth Token")).toHaveValue("");
  });

  it("B3 evita guardar sin cambios y omite habitaciones y contactos intactos", async () => {
    vi.mocked(fetchHotelConfig).mockResolvedValue({ hotel: {
      hotelId: "A", hotelName: "A original", rooms: [{ name: "Suite" }],
      contacts: { email: "local@example.org", phone: "123" }, channelConfigs: {},
      policies: { cancellation: { channels: ["Web"] } },
    } });
    const save = vi.fn(async () => Response.json({ ok: true }));
    vi.stubGlobal("fetch", save);
    render(<EditHotelForm hotelId="A" />);
    await screen.findByDisplayValue("A original");
    fireEvent.click(screen.getByRole("button", { name: "Guardar configuración" }));
    expect(save).not.toHaveBeenCalled();
    fireEvent.change(screen.getByDisplayValue("123"), { target: { value: "456" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar configuración" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const body = JSON.parse((save.mock.calls as any)[0][1].body);
    expect(body.updates).toEqual({ contacts: { phone: "456" } });
    expect(body.expected).toEqual({ contacts: { phone: "123" } });
  });

  it("carga valores existentes, muestra preview y guarda branding custom", async () => {
    (fetchHotelConfig as any).mockResolvedValue({
      hotel: {
        hotelId: "hotel999",
        hotelName: "Hotel Demo",
        defaultLanguage: "es",
        timezone: "UTC",
        country: "",
        city: "",
        address: "",
        postalCode: "",
        phone: "",
        channelConfigs: {},
        reservations: {},
        assistantBranding: {
          displayName: "Vera",
          roleLabel: "la asistente hotelera digital",
          acknowledgementLabel: "Encantada",
          avatarVariant: "female",
        },
      },
    });
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true, warnings: [] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    render(<EditHotelForm hotelId="hotel999" />);

    await screen.findByDisplayValue("Vera");
    expect(screen.getByDisplayValue("la asistente hotelera digital")).toBeInTheDocument();
    expect(screen.getByText("Hola, soy Vera, la asistente hotelera digital de Hotel Demo. ¿Cómo preferís que te llame?")).toBeInTheDocument();
    expect(screen.getByText("Encantada, Marcelo. ¿En qué puedo ayudarte hoy?")).toBeInTheDocument();
    expect(screen.getByLabelText("Encantado")).toBeInTheDocument();
    expect(screen.getByLabelText("Encantada")).toBeInTheDocument();
    expect(screen.getByLabelText("Un gusto")).toBeInTheDocument();
    expect(screen.getByLabelText("Femenino")).toBeChecked();
    expect(screen.getByLabelText("Masculino")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Nombre del asistente"), { target: { value: "BegaIA" } });
    fireEvent.change(screen.getByLabelText("Rol o presentación del asistente"), { target: { value: "el asistente hotelero digital" } });
    fireEvent.click(screen.getByLabelText("Encantado"));
    fireEvent.click(screen.getByLabelText("Masculino"));

    expect(screen.getByText("Hola, soy BegaIA, el asistente hotelero digital de Hotel Demo. ¿Cómo preferís que te llame?")).toBeInTheDocument();
    expect(screen.getByText("Encantado, Marcelo. ¿En qué puedo ayudarte hoy?")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Guardar configuración" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [, init] = fetchMock.mock.calls[0];
    const body = JSON.parse((init as RequestInit).body as string);

    expect(body.hotelId).toBe("hotel999");
    expect(body.updates.assistantBranding).toEqual({
      displayName: "BegaIA",
      roleLabel: "el asistente hotelero digital",
      avatarVariant: "male",
    });
    expect(screen.getByText("Configuración guardada correctamente.")).toBeInTheDocument();
  });

  it("muestra error controlado y no guarda cuando displayName excede el límite", async () => {
    (fetchHotelConfig as any).mockResolvedValue({
      hotel: {
        hotelId: "hotel999",
        hotelName: "Hotel Demo",
        defaultLanguage: "es",
        timezone: "UTC",
        country: "",
        city: "",
        address: "",
        postalCode: "",
        phone: "",
        channelConfigs: {},
        reservations: {},
        assistantBranding: {
          displayName: "Vera",
          roleLabel: "la asistente hotelera digital",
          acknowledgementLabel: "Encantada",
        },
      },
    });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    render(<EditHotelForm hotelId="hotel999" />);

    const displayNameInput = await screen.findByLabelText("Nombre del asistente");
    fireEvent.change(displayNameInput, { target: { value: "V".repeat(61) } });

    expect(screen.getByText("Máximo 60 caracteres para el nombre del asistente.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Guardar configuración" })).toBeDisabled();

    fireEvent.submit(document.getElementById("hotel-edit-form") as HTMLFormElement);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByText("El nombre del asistente no puede superar 60 caracteres.")).toBeInTheDocument();
  });

  it("limpiar ambos campos guarda fallback mediante assistantBranding null", async () => {
    (fetchHotelConfig as any).mockResolvedValue({
      hotel: {
        hotelId: "hotel999",
        hotelName: "Hotel Demo",
        defaultLanguage: "es",
        timezone: "UTC",
        country: "",
        city: "",
        address: "",
        postalCode: "",
        phone: "",
        channelConfigs: {},
        reservations: {},
        assistantBranding: {
          displayName: "Vera",
          roleLabel: "la asistente hotelera digital",
          acknowledgementLabel: "Encantada",
        },
      },
    });
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true, warnings: [] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    render(<EditHotelForm hotelId="hotel999" />);

    fireEvent.change(await screen.findByLabelText("Nombre del asistente"), { target: { value: "   " } });
    fireEvent.change(screen.getByLabelText("Rol o presentación del asistente"), { target: { value: "" } });

    expect(screen.getByText("Hola, soy BegaIA, el asistente hotelero digital de Hotel Demo. ¿Cómo preferís que te llame?")).toBeInTheDocument();
    expect(screen.getByText("Encantado, Marcelo. ¿En qué puedo ayudarte hoy?")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Guardar configuración" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [, init] = fetchMock.mock.calls[0];
    const body = JSON.parse((init as RequestInit).body as string);
    expect(body.updates.assistantBranding).toBeNull();
  });
});
