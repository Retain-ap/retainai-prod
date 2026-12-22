import React, { useMemo } from "react";
import LeadDrawer from "./LeadDrawer";
import { clientActivity } from "./clientActivity";
import { dayKeyNow } from "./appointmentDateTime";
import { rebookingSuggestions } from "../rebooking";

/**
 * One client's details beside whatever page they were opened from. Works out
 * what the page behind already knows: how recently they were in touch, and
 * their line of visits.
 */
export default function ClientDrawer({
  lead, setLead, leads, appointments, timeZone, user,
  onEditLead, onDeleteLead, onContactedLead, onUpdateLead, onEmailPermissionChange, onDraftFollowUp, onOpenAppointments,
}) {
  const current = lead ? leads.find((item) => item.id === lead.id) : null;
  const activity = useMemo(
    () => (current ? clientActivity(leads, appointments, timeZone).get(current) : undefined),
    [current, leads, appointments, timeZone]
  );
  const today = dayKeyNow(timeZone);
  // The whole list, because a client with one visit borrows the usual gap of the others.
  const visits = useMemo(
    () => (current ? rebookingSuggestions({ leads, appointments, user, today, timeZone }).find((item) => item.lead === current) || null : null),
    [current, leads, appointments, user, today, timeZone]
  );
  if (!lead) return null;
  return (
    <LeadDrawer
      key={lead.email || lead.id}
      lead={lead}
      status={activity && (activity.last ? activity.status : "new")}
      visits={visits}
      today={today}
      onClose={() => setLead(null)}
      onEdit={() => {
        setLead(null);
        onEditLead(lead);
      }}
      onDelete={async () => {
        const deleted = await onDeleteLead(lead.id);
        if (deleted) setLead(null);
      }}
      onContacted={() => onContactedLead?.(lead)}
      onDraftFollowUp={onDraftFollowUp}
      onOpenAppointments={onOpenAppointments}
      onUpdateLead={onUpdateLead}
      onEmailPermissionChange={onEmailPermissionChange}
      user={user}
    />
  );
}
