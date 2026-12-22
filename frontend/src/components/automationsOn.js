import { useEffect, useState } from "react";
import api from "./AutomationsService";

const BUSY_TRIES = 5;
const BUSY_WAIT = 1500;

/** The ways these steps write to the client: "send_email", "send_whatsapp", both or neither. */
export function messagesOf(steps) {
  return [...new Set((steps || []).flatMap((step) => [
    ...(step?.type === "send_email" || step?.type === "send_whatsapp" ? [step.type] : []),
    ...messagesOf(step?.then),
  ]))];
}

const quietDays = (trigger) => Number(trigger.days || 3);

/**
 * True when both start at the same moment for the same client. How far back an
 * automation looks (within_days, within_hours) does not change the moment; how
 * long a client has been quiet does.
 */
export function startsTogether(a, b) {
  return Boolean(a?.type) && a.type === b?.type && (a.type !== "no_reply" || quietDays(a) === quietDays(b));
}

/** The automations already on that write to the same client, in the same way and at the same moment, as `flow`. */
export function twinsOn(flow, flows) {
  const ways = messagesOf(flow.steps);
  return flows.filter((other) => other.enabled && other.id !== flow.id && startsTogether(flow.trigger, other.trigger)
    && messagesOf(other.steps).some((way) => ways.includes(way)));
}

/**
 * The automations that are on and write to clients. `known` is null while they
 * load and false when they could not be read, so no one is told that something
 * is off when it may be on.
 */
export function useAutomationsOn(userEmail) {
  const [state, setState] = useState({ known: null, on: [] });
  useEffect(() => {
    let current = true;
    let timer = 0;
    const read = async (tries) => {
      try {
        const { flows = [] } = await api.listFlows(userEmail);
        if (current) setState({ known: true, on: flows.filter((flow) => flow.enabled && messagesOf(flow.steps).length) });
      } catch (error) {
        if (!current) return;
        // The server refuses to read them for a moment while a run is writing.
        if (error?.status === 409 && tries < BUSY_TRIES) timer = setTimeout(() => read(tries + 1), BUSY_WAIT);
        else setState({ known: false, on: [] });
      }
    };
    read(1);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [userEmail]);
  return state;
}
