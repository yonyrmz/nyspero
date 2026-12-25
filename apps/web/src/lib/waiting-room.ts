import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type AppointmentStatus, api } from "./api.ts";

export type WaitingRoomAppointment = {
  id: string;
  code: string;
  customer: {
    id: string;
    shortId: string;
    firstName: string;
    lastName: string;
    email: string | null;
    phone: string | null;
    name?: string;
  };
  service: { id: string | null; name: string };
  startsAt: string;
  estado: AppointmentStatus;
  checkedInAt: string | null;
  attendedAt: string | null;
};

export type WaitingRoomAction = "check-in" | "start" | "finish";

const key = (businessId: string) => ["businesses", businessId, "waiting-room"] as const;

/** Turnos del día en vivo, actualizados cada 10 segundos. */
export function useWaitingRoom(businessId: string) {
  return useQuery({
    queryKey: key(businessId),
    queryFn: async () =>
      (
        await api<{ appointments: WaitingRoomAppointment[] }>(
          `/api/businesses/${businessId}/waiting-room`,
        )
      ).appointments,
    refetchInterval: 10_000,
  });
}

/** Check-in, iniciar atención o finalizar un turno; recarga la sala al terminar. */
export function useWaitingRoomAction(businessId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ appointmentId, action }: { appointmentId: string; action: WaitingRoomAction }) =>
      api(`/api/businesses/${businessId}/appointments/${appointmentId}/${action}`, {
        method: "POST",
        body: {},
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key(businessId) }),
  });
}
