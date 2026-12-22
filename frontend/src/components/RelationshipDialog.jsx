import React from "react";
import { Dialog, DialogBackdrop, DialogPanel, DialogTitle } from "@headlessui/react";
import { LuX } from "react-icons/lu";
import VisitLine, { VisitAxis } from "./VisitLine";
import { formatDateKey, parseAppointmentDateTime } from "./appointmentDateTime";
import { formatPhone } from "./clientText";
import { contactUpdates } from "./contactUpdates";
import { HEALTH_RULES, leadName, money } from "./clientHealth";

const DAY = { year: "numeric", month: "short", day: "numeric" };
const MOMENT = { ...DAY, hour: "numeric", minute: "2-digit" };

function events(lead, item) {
  return [
    ["Client added", lead.createdAt || lead.created_at],
    ["Last completed visit", item?.lastVisit],
    ["Last contact recorded", lead.last_outreach_at || lead.last_contacted],
    ["Last message sent", lead.last_outbound_at],
    ["Last reply from the client", lead.last_inbound_at || lead.last_reply_at],
    ["Details updated", lead.updated_at],
  ].filter(([, at]) => at)
    .map(([label, at]) => ({ label, day: /^\d{4}-\d{2}-\d{2}$/.test(at) ? at : "", at: parseAppointmentDateTime(at) }))
    .sort((a, b) => (b.at?.getTime() || 0) - (a.at?.getTime() || 0));
}

/**
 * Where one client stands: their visits, how the score adds up, the latest note
 * and what is on record. Stays mounted while it leaves; `person` keeps the last
 * client until the next one opens.
 */
export default function RelationshipDialog({ open, person, onClose, ...rest }) {
  return (
    <Dialog open={open && Boolean(person)} onClose={onClose} className="ui-dialog">
      <DialogBackdrop transition className="ui-dialog-scrim" />
      <div className="ui-dialog-layout">
        <DialogPanel transition className="ui-dialog-panel rel">
          {person ? <Relationship {...person} onClose={onClose} {...rest} /> : null}
        </DialogPanel>
      </div>
    </Dialog>
  );
}

function Relationship({ lead, health, item, today, onClose, onOpenClient }) {
  const note = contactUpdates(lead).at(-1)?.text || lead.summary;
  const history = events(lead, item);
  const reach = [formatPhone(lead.phone || lead.phone_number), lead.email, lead.email_opt_out ? "Unsubscribed from email" : ""].filter(Boolean);
  return (
    <>
      <div className="ui-dialog-head">
        <DialogTitle as="h2">{leadName(lead)}</DialogTitle>
        <button type="button" className="ui-close" aria-label="Close" onClick={onClose}><LuX aria-hidden="true" /></button>
      </div>
      <p className="rel-reach">{reach.length ? reach.map((way) => <span key={way}>{way}</span>) : "No phone number or email address on file"}</p>
      {item ? (
        <VisitAxis ruler={false} today={today} className="rel-line">
          <span className="va-rule" aria-hidden="true" />
          <VisitLine item={item} today={today} dates="always" />
        </VisitAxis>
      ) : null}

      <section>
        <h3>Health score</h3>
        <dl className="rel-sum">
          {health.parts.map((part, index) => (
            <div key={part.label}><dt>{part.label}</dt><dd>{index && part.points >= 0 ? "+" : part.points < 0 ? "−" : ""}{Math.abs(part.points)}</dd></div>
          ))}
          <div className="is-total"><dt>Score, out of 100</dt><dd>{health.score}</dd></div>
        </dl>
        <p><b>{health.label}.</b> {HEALTH_RULES[health.kind]}.</p>
        {health.spend > 0 ? <p>{money(health.spend)} is recorded for this client. It is not part of the score.</p> : null}
      </section>

      <section>
        <h3>Latest note</h3>
        <p>{note || "No notes yet. Add one in the client's details."}</p>
      </section>

      <section>
        <h3>On record</h3>
        {history.length ? (
          <div className="timeline">
            {history.map(({ label, day, at }) => (
              <div className="timeline-item" key={label}>
                <strong>{label}</strong> <small>{day ? formatDateKey(day, DAY) : at?.toLocaleString(undefined, MOMENT) || "Date unavailable"}</small>
              </div>
            ))}
          </div>
        ) : <p>Nothing is recorded for this client yet.</p>}
      </section>

      <div className="ui-actions rel-foot">
        {onOpenClient ? <button type="button" className="product-button primary" onClick={() => onOpenClient(lead)}>Open client</button> : null}
        <button type="button" className="product-button" onClick={onClose}>Close</button>
      </div>
    </>
  );
}
