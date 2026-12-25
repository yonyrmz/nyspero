import type {
  ClosureInput,
  LocationInput,
  ProfessionalInput,
  ServiceInput,
  StaffBookingInput,
  WeeklyHoursInput,
} from "@nyspero/core";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ApiError,
  type Appointment,
  api,
  type Closure,
  type CustomerSummary,
  type HolidaySettings,
  type Location,
  type Professional,
  type Service,
  type WeeklyRange,
} from "./api.ts";

/** Endpoints and query keys for one business. */
export function businessKeys(businessId: string) {
  const base = `/api/businesses/${businessId}`;
  const keys = {
    locations: ["businesses", businessId, "locations"],
    services: ["businesses", businessId, "services"],
    professionals: ["businesses", businessId, "professionals"],
    hours: ["businesses", businessId, "hours"],
    closures: ["businesses", businessId, "closures"],
    appointments: ["businesses", businessId, "appointments"],
    holidays: ["businesses", businessId, "holidays"],
  } as const;
  return { base, keys };
}

export function useLocations(businessId: string) {
  const { base, keys } = businessKeys(businessId);
  return useQuery({
    queryKey: keys.locations,
    queryFn: async () => (await api<{ locations: Location[] }>(`${base}/locations`)).locations,
  });
}

export function useLocationMutations(businessId: string) {
  const { base, keys } = businessKeys(businessId);
  const queryClient = useQueryClient();
  // Locations change what services and professionals show, and the hours they have.
  const onSuccess = () => {
    queryClient.invalidateQueries({ queryKey: keys.locations });
    queryClient.invalidateQueries({ queryKey: keys.services });
    queryClient.invalidateQueries({ queryKey: keys.professionals });
    queryClient.invalidateQueries({ queryKey: keys.hours });
  };
  return {
    save: useMutation({
      mutationFn: ({ id, input }: { id?: string; input: LocationInput }) =>
        id
          ? api(`${base}/locations/${id}`, { method: "PATCH", body: input })
          : api(`${base}/locations`, { method: "POST", body: input }),
      onSuccess,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api(`${base}/locations/${id}`, { method: "DELETE" }),
      onSuccess,
    }),
  };
}

export function useServices(businessId: string) {
  const { base, keys } = businessKeys(businessId);
  return useQuery({
    queryKey: keys.services,
    queryFn: async () => (await api<{ services: Service[] }>(`${base}/services`)).services,
  });
}

export function useServiceMutations(businessId: string) {
  const { base, keys } = businessKeys(businessId);
  const queryClient = useQueryClient();
  const onSuccess = () => {
    queryClient.invalidateQueries({ queryKey: keys.services });
    queryClient.invalidateQueries({ queryKey: keys.professionals });
    queryClient.invalidateQueries({ queryKey: keys.locations });
  };
  return {
    save: useMutation({
      mutationFn: ({ id, input }: { id?: string; input: ServiceInput }) =>
        id
          ? api(`${base}/services/${id}`, { method: "PATCH", body: input })
          : api(`${base}/services`, { method: "POST", body: input }),
      onSuccess,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api(`${base}/services/${id}`, { method: "DELETE" }),
      onSuccess,
    }),
  };
}

export function useProfessionals(businessId: string) {
  const { base, keys } = businessKeys(businessId);
  return useQuery({
    queryKey: keys.professionals,
    queryFn: async () =>
      (await api<{ professionals: Professional[] }>(`${base}/professionals`)).professionals,
  });
}

export function useProfessionalMutations(businessId: string) {
  const { base, keys } = businessKeys(businessId);
  const queryClient = useQueryClient();
  const onSuccess = () => {
    queryClient.invalidateQueries({ queryKey: keys.professionals });
    queryClient.invalidateQueries({ queryKey: keys.hours });
    queryClient.invalidateQueries({ queryKey: keys.locations });
  };
  return {
    /**
     * Saves the professional, then their hours at each location they work at (an empty
     * list follows the location's hours), then their photo: a new one, null to remove it,
     * or left out to keep it.
     */
    save: useMutation({
      mutationFn: async ({
        id,
        input,
        hours,
        photo,
      }: {
        id?: string;
        input: ProfessionalInput;
        hours: Record<string, WeeklyRange[]>;
        photo?: Blob | null;
      }) => {
        const { professional } = id
          ? await api<{ professional: { id: string } }>(`${base}/professionals/${id}`, {
              method: "PATCH",
              body: input,
            })
          : await api<{ professional: { id: string } }>(`${base}/professionals`, {
              method: "POST",
              body: input,
            });
        for (const [locationId, ranges] of Object.entries(hours)) {
          const body: WeeklyHoursInput = { locationId, resourceId: professional.id, hours: ranges };
          await api(`${base}/hours`, { method: "PUT", body });
        }
        const photoPath = `${base}/professionals/${professional.id}/photo`;
        if (photo === null) await api(photoPath, { method: "DELETE" });
        if (photo) {
          const res = await fetch(photoPath, {
            method: "PUT",
            headers: { "content-type": photo.type },
            body: photo,
            credentials: "same-origin",
          });
          const data = await res.json().catch(() => null);
          if (!res.ok) throw new ApiError(res.status, data?.error?.code ?? "unknown_error");
        }
        return professional;
      },
      onSuccess,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api(`${base}/professionals/${id}`, { method: "DELETE" }),
      onSuccess,
    }),
  };
}

export type LocationHours = {
  locationId: string;
  /** The location's own hours. */
  business: WeeklyRange[];
  /** Professionals with their own hours there. */
  professionals: Record<string, WeeklyRange[]>;
};

const hoursQuery = (businessId: string, locationId: string | null) => {
  const { base, keys } = businessKeys(businessId);
  return {
    queryKey: [...keys.hours, locationId],
    queryFn: () =>
      api<LocationHours>(
        `${base}/hours${locationId ? `?locationId=${encodeURIComponent(locationId)}` : ""}`,
      ),
  };
};

/** A location's hours; without one, the first location's. */
export function useHours(businessId: string, locationId: string | null = null) {
  return useQuery(hoursQuery(businessId, locationId));
}

/** The hours at several locations, keyed by location, once all have loaded. */
export function useHoursAt(businessId: string, locationIds: string[]) {
  return useQueries({
    queries: locationIds.map((locationId) => hoursQuery(businessId, locationId)),
    combine: (results): Record<string, LocationHours> | null => {
      const byLocation: Record<string, LocationHours> = {};
      for (const result of results) {
        if (!result.data) return null;
        byLocation[result.data.locationId] = result.data;
      }
      return byLocation;
    },
  });
}

export function useSaveHours(businessId: string) {
  const { base, keys } = businessKeys(businessId);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: WeeklyHoursInput) => api(`${base}/hours`, { method: "PUT", body }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.hours }),
  });
}

export function useClosures(businessId: string) {
  const { base, keys } = businessKeys(businessId);
  const queryClient = useQueryClient();
  const onSuccess = () => queryClient.invalidateQueries({ queryKey: keys.closures });
  return {
    list: useQuery({
      queryKey: keys.closures,
      queryFn: async () => (await api<{ closures: Closure[] }>(`${base}/closures`)).closures,
    }),
    add: useMutation({
      mutationFn: (body: ClosureInput) => api(`${base}/closures`, { method: "POST", body }),
      onSuccess,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api(`${base}/closures/${id}`, { method: "DELETE" }),
      onSuccess,
    }),
  };
}

export function useAppointments(
  businessId: string,
  range: { from: string; to: string } | null,
  { includeCancelled = false } = {},
) {
  const { base, keys } = businessKeys(businessId);
  return useQuery({
    queryKey: [...keys.appointments, range, includeCancelled],
    enabled: range !== null,
    queryFn: async () => {
      const query = new URLSearchParams({
        from: range?.from ?? "",
        to: range?.to ?? "",
        ...(includeCancelled ? { includeCancelled: "true" } : {}),
      });
      return (await api<{ appointments: Appointment[] }>(`${base}/appointments?${query}`))
        .appointments;
    },
  });
}

/** Free times on `date` for a new appointment at a location, with who is free at each. */
export function useNewAppointmentSlots(
  businessId: string,
  locationId: string | null,
  serviceId: string | null,
  date: string,
) {
  const { base, keys } = businessKeys(businessId);
  return useQuery({
    queryKey: [...keys.appointments, "slots", locationId, serviceId, date],
    enabled: serviceId !== null && locationId !== null,
    queryFn: async () =>
      (
        await api<{ slots: { time: string; resourceIds: string[] }[] }>(
          `${base}/appointments/slots?${new URLSearchParams({
            locationId: locationId ?? "",
            serviceId: serviceId ?? "",
            date,
          })}`,
        )
      ).slots,
  });
}

export function useCreateAppointment(businessId: string) {
  const { base, keys } = businessKeys(businessId);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: StaffBookingInput) =>
      api<{ appointment: Appointment }>(`${base}/appointments`, { method: "POST", body: input }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: keys.appointments });
      queryClient.invalidateQueries({ queryKey: ["businesses", businessId, "customers"] });
    },
  });
}

/** Customers matching a name, phone or email, for picking one in a form. */
export function useCustomerSearch(businessId: string, query: string) {
  const { base } = businessKeys(businessId);
  const q = query.trim();
  return useQuery({
    queryKey: ["businesses", businessId, "customers", "search", q],
    enabled: q.length >= 2,
    queryFn: async () =>
      (await api<{ customers: CustomerSummary[] }>(`${base}/customers?q=${encodeURIComponent(q)}`))
        .customers,
    placeholderData: (previous) => previous,
  });
}

/** Times an appointment could move to on `date` for `serviceId`, with who is free at each. */
export function useAppointmentSlots(
  businessId: string,
  appointmentId: string,
  locationId: string | null,
  serviceId: string | null,
  date: string,
) {
  const { base, keys } = businessKeys(businessId);
  return useQuery({
    queryKey: [...keys.appointments, appointmentId, "slots", locationId, serviceId, date],
    enabled: serviceId !== null,
    queryFn: async () =>
      (
        await api<{ slots: { time: string; resourceIds: string[] }[] }>(
          `${base}/appointments/${appointmentId}/slots?${new URLSearchParams({
            ...(locationId ? { locationId } : {}),
            serviceId: serviceId ?? "",
            date,
          })}`,
        )
      ).slots,
  });
}

export function useRescheduleAppointment(businessId: string) {
  const { base, keys } = businessKeys(businessId);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      ...body
    }: {
      id: string;
      locationId?: string;
      serviceId: string;
      resourceId: string | null;
      date: string;
      time: string;
    }) => api(`${base}/appointments/${id}`, { method: "PATCH", body }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: keys.appointments });
      // Customer histories show the appointment too.
      queryClient.invalidateQueries({ queryKey: ["businesses", businessId, "customers"] });
    },
  });
}

export function useCancelAppointment(businessId: string) {
  const { base, keys } = businessKeys(businessId);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api(`${base}/appointments/${id}/cancel`, { method: "POST", body: {} }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.appointments }),
  });
}

/** Marks an appointment as a no-show (the customer didn't come), or undoes it. */
export function useNoShow(businessId: string) {
  const { base, keys } = businessKeys(businessId);
  const queryClient = useQueryClient();
  const onSuccess = () => queryClient.invalidateQueries({ queryKey: keys.appointments });
  return {
    mark: useMutation({
      mutationFn: (id: string) =>
        api(`${base}/appointments/${id}/no-show`, { method: "POST", body: {} }),
      onSuccess,
    }),
    undo: useMutation({
      mutationFn: (id: string) => api(`${base}/appointments/${id}/no-show`, { method: "DELETE" }),
      onSuccess,
    }),
  };
}

export function useHolidays(businessId: string, language: string) {
  const { base, keys } = businessKeys(businessId);
  const queryClient = useQueryClient();
  return {
    list: useQuery({
      queryKey: [...keys.holidays, language],
      queryFn: () => api<HolidaySettings>(`${base}/holidays?lang=${language}`),
    }),
    decide: useMutation({
      mutationFn: ({ date, closed }: { date: string; closed: boolean }) =>
        api(`${base}/holidays/${date}`, { method: "PUT", body: { closed } }),
      onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.holidays }),
    }),
  };
}
