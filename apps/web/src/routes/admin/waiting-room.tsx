import { RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { PageHeader } from "../../components/controls.tsx";
import { Alert, Badge, Button, Spinner } from "../../components/ui.tsx";
import { cn } from "../../lib/cn.ts";
import { errorMessage } from "../../lib/forms.ts";
import {
  useWaitingRoom,
  useWaitingRoomAction,
  type WaitingRoomAppointment,
} from "../../lib/waiting-room.ts";
import { useBusinessContext } from "./business.tsx";

const TONE: Record<string, "neutral" | "brand" | "warning" | "success" | "danger"> = {
  confirmed: "brand",
  en_espera: "warning",
  en_atencion: "brand",
  completado: "success",
  cancelled: "neutral",
  no_show: "danger",
  pending_payment: "warning",
};

/** Live waiting room for today, with real check-in, start and finish actions. */
export function WaitingRoomPage() {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? "es";
  const { business } = useBusinessContext();
  const room = useWaitingRoom(business.id);
  const action = useWaitingRoomAction(business.id);
  const canCheckIn = business.access.role !== "professional";

  const time = (iso: string | null) =>
    iso
      ? new Intl.DateTimeFormat(language, {
          hour: "2-digit",
          minute: "2-digit",
          timeZone: business.timezone,
        }).format(new Date(iso))
      : null;

  const rows = room.data ?? [];
  const waiting = rows.filter((row) => row.estado === "en_espera").length;
  const attended = rows.filter((row) => row.estado === "en_atencion").length;
  const done = rows.filter((row) => row.estado === "completado").length;

  return (
    <div>
      <PageHeader
        title={t("waitingRoom.title")}
        subtitle={t("waitingRoom.subtitle")}
        actions={
          <Button variant="secondary" onClick={() => room.refetch()} loading={room.isFetching}>
            <RefreshCw className="size-4" aria-hidden />
            {room.isFetching ? t("waitingRoom.updating") : t("waitingRoom.refresh")}
          </Button>
        }
      />

      <div className="mb-5 flex flex-wrap items-center gap-3">
        <Badge tone="success">
          <span className="mr-1.5 inline-block size-1.5 rounded-full bg-emerald-500" aria-hidden />
          {t("waitingRoom.live")}
        </Badge>
        <span className="text-sm text-zinc-600">
          {t("waitingRoom.summary", { waiting, attended, done })}
        </span>
      </div>

      {action.isError && (
        <div className="mb-4">
          <Alert>{errorMessage(t, action.error)}</Alert>
        </div>
      )}

      {room.isPending ? (
        <Spinner />
      ) : room.isError ? (
        <Alert>{errorMessage(t, room.error)}</Alert>
      ) : rows.length === 0 ? (
        <div className="rounded-xl border border-zinc-200 bg-white px-6 py-12 text-center text-sm text-zinc-500">
          {t("waitingRoom.empty")}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-zinc-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-zinc-200 bg-zinc-50 text-xs font-semibold tracking-wide text-zinc-500 uppercase">
              <tr>
                <th className="px-4 py-3 whitespace-nowrap">{t("waitingRoom.colTime")}</th>
                <th className="px-4 py-3">{t("waitingRoom.colCustomer")}</th>
                <th className="px-4 py-3">{t("waitingRoom.colService")}</th>
                <th className="px-4 py-3">{t("waitingRoom.colStatus")}</th>
                <th className="px-4 py-3 text-right">{t("waitingRoom.colActions")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {rows.map((row) => (
                <tr key={row.id} className={cn(row.estado === "en_atencion" && "bg-brand-50/40")}>
                  <td className="px-4 py-3 align-top whitespace-nowrap">
                    <span className="font-semibold text-zinc-900 tabular-nums">
                      {time(row.startsAt)}
                    </span>
                    <span className="mt-0.5 block font-mono text-xs text-zinc-400">{row.code}</span>
                  </td>
                  <td className="px-4 py-3 align-top">
                    <span className="font-medium text-zinc-900">{customerName(row)}</span>
                    {(row.checkedInAt || row.attendedAt) && (
                      <span className="mt-0.5 block text-xs text-zinc-500">
                        {row.checkedInAt &&
                          t("waitingRoom.checkedInAt", { time: time(row.checkedInAt) })}
                        {row.checkedInAt && row.attendedAt && " · "}
                        {row.attendedAt &&
                          t("waitingRoom.attendedAt", { time: time(row.attendedAt) })}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 align-top text-zinc-600">{row.service.name}</td>
                  <td className="px-4 py-3 align-top">
                    <Badge tone={TONE[row.estado] ?? "neutral"}>
                      {t(`waitingRoom.statuses.${row.estado}`)}
                    </Badge>
                  </td>
                  <td className="px-4 py-3 text-right align-top">
                    <RowAction
                      row={row}
                      canCheckIn={canCheckIn}
                      pending={action.isPending && action.variables?.appointmentId === row.id}
                      onAction={(nextAction) =>
                        action.mutate({ appointmentId: row.id, action: nextAction })
                      }
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function customerName(row: WaitingRoomAppointment) {
  const explicit = row.customer.name;
  if (explicit && explicit.trim() !== "") return explicit;
  return `${row.customer.firstName} ${row.customer.lastName}`.trim();
}

function RowAction({
  row,
  canCheckIn,
  pending,
  onAction,
}: {
  row: WaitingRoomAppointment;
  canCheckIn: boolean;
  pending: boolean;
  onAction: (action: "check-in" | "start" | "finish") => void;
}) {
  const { t } = useTranslation();
  if (row.estado === "confirmed" && canCheckIn) {
    return (
      <Button size="sm" loading={pending} onClick={() => onAction("check-in")}>
        {t("waitingRoom.checkIn")}
      </Button>
    );
  }
  if (row.estado === "en_espera") {
    return (
      <Button size="sm" loading={pending} onClick={() => onAction("start")}>
        {t("waitingRoom.start")}
      </Button>
    );
  }
  if (row.estado === "en_atencion") {
    return (
      <Button size="sm" variant="secondary" loading={pending} onClick={() => onAction("finish")}>
        {t("waitingRoom.finish")}
      </Button>
    );
  }
  return <span className="text-xs text-zinc-400">—</span>;
}
