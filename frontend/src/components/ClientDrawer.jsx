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
  onEditLead, onDeleteLead, onContactedLead, onUpdateLead, onEmailPermissionChange, onDraftFollowUp, onOpenAppointments,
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
  // Leaving with the line it had, not an empty one.
  const [line, setLine] = useState(visits);
  if (lead && line !== visits) setLine(visits);

  if (!shown) return null;
  const close = () => setLead(null);
  return (
    <LeadDrawer
      open={Boolean(lead)}
      lead={shown}
      visits={lead ? visits : line}
      visitsKnown={visitsKnown}
      today={today}
      onClose={close}
      onEdit={() => {
        close();
        onEditLead?.(shown);
      }}
      onDelete={async () => {
        if (await onDeleteLead?.(shown.id)) close();
      }}
      onContacted={onContactedLead ? () => onContactedLead(shown) : undefined}
      onDraftFollowUp={onDraftFollowUp}
      onOpenAppointments={onOpenAppointments}
      onUpdateLead={onUpdateLead}
      onEmailPermissionChange={onEmailPermissionChange}
      user={user}
    />
  );
}
