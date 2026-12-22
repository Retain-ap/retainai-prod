import React, { useMemo, useState } from "react";
import LeadDrawer from "./LeadDrawer";
import { dayKeyNow } from "./appointmentDateTime";
import { clientVisits } from "./clientVisits";

/**
 * One client's details over whatever page they were opened from, with their
 * line of visits. Always mounted: it keeps the last client while it leaves.
 */
export default function ClientDrawer({
  lead, setLead, leads, appointments, timeZone, user, visitsKnown = true,
  onEditLead, onDeleteLead, onContactedLead, onUpdateLead, onEmailPermissionChange, onDraftFollowUp, onAddBooking, onOpenAppointments,
}) {
  const [shown, setShown] = useState(lead || null);
  if (lead && lead !== shown) setShown(lead);
  const current = shown ? leads.find((item) => String(item.id ?? item.email) === String(shown.id ?? shown.email)) : null;
  const today = dayKeyNow(timeZone);
  // The whole list, because a client with one visit borrows the usual gap of the others.
  const visits = useMemo(
    () => (current && lead ? clientVisits({ leads, appointments, user, today, timeZone }).get(current) || null : null),
    [current, lead, leads, appointments, user, today, timeZone]
  );
  // The line it had, while the drawer leaves and while a delete is on its way:
  // the client is out of the list by then, which is not the same as no visits.
  const id = shown ? String(shown.id ?? shown.email) : "";
  const [line, setLine] = useState({ id, visits });
  if (lead && current && (line.id !== id || line.visits !== visits)) setLine({ id, visits });

  // The list's copy, which another device may have changed since this was opened.
  const client = current || shown;
  const close = () => setLead(null);
  return (
    <LeadDrawer
      open={Boolean(lead)}
      lead={client}
      visits={lead && current ? visits : line.id === id ? line.visits : null}
      visitsKnown={visitsKnown}
      today={today}
      onClose={close}
      onEdit={() => {
        close();
        onEditLead?.(client);
      }}
      onDelete={async () => {
        const gone = client?.id;
        // Someone else may have been opened while this one was being deleted.
        if (await onDeleteLead?.(gone)) setLead((open) => (String(open?.id) === String(gone) ? null : open));
      }}
      onContacted={onContactedLead ? () => onContactedLead(client) : undefined}
      onDraftFollowUp={onDraftFollowUp}
      onAddBooking={onAddBooking}
      onOpenAppointments={onOpenAppointments}
      onUpdateLead={onUpdateLead}
      onEmailPermissionChange={onEmailPermissionChange}
      user={user}
    />
  );
}
