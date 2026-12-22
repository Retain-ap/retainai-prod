import { workspaceRequest } from "../workspaceRequest";
import { useCallback, useEffect, useRef, useState } from "react";
import { apiUrl } from "../apiBase";

const empty = { appointments: [], timezone: "", error: "", loading: false };

// One source per mounted dashboard. Never share a promise or a result across workspaces.
export default function useAppointmentFeed(workspace, calendarVisible) {
  const [state, setState] = useState(empty);
  const pending = useRef(null);

  const reload = useCallback(async () => {
    if (!workspace) return;
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    setState(previous => ({
      ...(previous.workspace === workspace ? previous : empty),
      workspace,
      loading: true,
    }));
    try {
      const response = await workspaceRequest(apiUrl("appointments/" + encodeURIComponent(workspace)), {
        credentials: "include",
        headers: { Accept: "application/json" },
        signal: request.signal,
      });
      const data = response.data;
      if (!response.ok) throw new Error(data?.error || "Appointments could not be loaded");
      if (!Array.isArray(data?.appointments)) throw new Error("Appointments response was incomplete");
      if (!request.signal.aborted) {
        setState({ workspace, updated: Date.now(), appointments: data.appointments, timezone: data.timezone || "", error: "", loading: false });
      }
    } catch (error) {
      if (!request.signal.aborted) {
        setState(previous => ({ ...previous, loading: false, error: error?.message || "Appointments could not be loaded" }));
      }
    } finally {
      if (pending.current === request) pending.current = null;
    }
  }, [workspace]);

  // Shows one booking as the server just saved it, without waiting for a reload.
  const replace = useCallback((saved) => {
    if (!saved?.id) return;
    setState(previous => (previous.workspace === workspace
      ? { ...previous, appointments: previous.appointments.map(item => (String(item.id) === String(saved.id) ? { ...item, ...saved } : item)) }
      : previous));
  }, [workspace]);

  useEffect(() => {
    if (!workspace) {
      setState(empty);
      return;
    }
    reload();
    const refresh = event => {
      if (event.detail?.reusePending && pending.current) return;
      reload();
    };
    window.addEventListener("appointments:changed", refresh);
    return () => {
      pending.current?.abort();
      pending.current = null;
      window.removeEventListener("appointments:changed", refresh);
    };
  }, [workspace, reload]);

  useEffect(() => {
    if (!calendarVisible || !workspace) return;
    // Re-opened calendars refresh, but a direct link reuses the dashboard's first load.
    const refreshIfIdle = () => {
      if (document.visibilityState === "visible" && !pending.current) reload();
    };
    refreshIfIdle();
    document.addEventListener("visibilitychange", refreshIfIdle);
    return () => document.removeEventListener("visibilitychange", refreshIfIdle);
  }, [calendarVisible, workspace, reload]);

  return { ...(state.workspace === workspace ? state : { ...empty, loading: Boolean(workspace) }), reload, replace };
}
