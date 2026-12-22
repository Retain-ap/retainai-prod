import FeedNotice, { unavailable } from "./FeedNotice";
import { clientActivity } from "./clientActivity";
// src/components/LeadsDashboard.jsx
import React, { useMemo, useState } from "react";
import LeadDrawer from "./LeadDrawer";
import ImportSourceChooser from "./ImportSourceChooser";
import { importSourcePath } from "./contactImportSources";

export default function LeadsDashboard({ clientFeed, appointmentFeed,
  leads, appointments, attentionOnly, onAttention, onShowAll,
  loading,
  onAddLead,
  onEditLead,
  onDeleteLead,
  user,
  drawerLead,
  setDrawerLead,
  onEmailPermissionChange,
  onContactedLead,
  onUpdateLead,
  onImportLeads,
}) {
  const [search, setSearch] = useState("");
  const [choosingImportSource, setChoosingImportSource] = useState(false);

  // --- THEME ---
  const UI = {
    BG: "#181a1b",
    PANEL: "#202022",
    INPUT: "#232323",
    CARD: "#2a2a2e",
    BORDER: "#2b2b2f",
    TEXT: "#e9edef",
    SUB: "#9aa4ad",
    ACCENT: "#38ff98",
    BADGE_COLD: "#e66565",
    BADGE_WARN: "#f7cb53",
    BADGE_OK: "#1bc982",
    HOVER: "#242428",
  };

  // Filtered leads
  const zone = appointmentFeed?.timezone || user?.timezone;
  const activity = useMemo(() => clientActivity(leads, appointments, zone), [leads, appointments, zone]);
  // Match the row's label; a saved status can be weeks old.
  const drawerActivity = activity.get(leads.find(lead => lead.id === drawerLead?.id));
  const attention = useMemo(() => leads.filter(lead => activity.get(lead).status !== "active"), [leads, activity]);
  const filteredLeads = useMemo(() => {
    const rows = attentionOnly ? attention : leads;
    if (!search) return rows;
    const q = search.toLowerCase();
    return rows.filter((lead) =>
      [lead.name, lead.email, ...(lead.tags || [])]
        .join(" ")
        .toLowerCase()
        .includes(q)
    );
  }, [leads, search, attention, attentionOnly]);

  // --- Action Button Style ---
  const actionBtnStyle = {
    background: "#282828",
    color: UI.TEXT,
    border: "1px solid #2e2e2e",
    borderRadius: 10,
    padding: "10px 14px",
    minHeight: 44,
    fontWeight: 800,
    fontSize: 16,
    cursor: "pointer",
    transition: "transform .05s ease, background .15s ease, border-color .15s ease",
  };

  function handleImportSource(source) {
    setChoosingImportSource(false);
    if (typeof onImportLeads === "function") {
      onImportLeads(source);
      return;
    }
    // Without the dashboard's handler, still open the contact importer
    // rather than starting any provider authorization.
    window.location.assign(importSourcePath(source));
  }

  return (
    <div style={{ width: "100%", minHeight: "100vh", position: "relative", background: "transparent" }}>
      <FeedNotice clientFeed={clientFeed} appointmentFeed={appointmentFeed} />
      {/* Top bar */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "1fr auto",
          alignItems: "center",
          gap: 20,
          padding: "0 0 18px 0",
          borderBottom: `1px solid ${UI.BORDER}`,
        }}
      >
        <input
          style={{
            background: UI.INPUT,
            color: UI.TEXT,
            border: `1px solid ${UI.BORDER}`,
            borderRadius: 12,
            fontSize: 16,
            padding: "12px 18px",
            width: "100%",
            outline: "none",
            boxSizing: "border-box",
          }}
          aria-label="Search clients"
          placeholder="Search by name, email, tag..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />

        <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
          <button
            style={actionBtnStyle}
            onMouseEnter={(e) => (e.currentTarget.style.borderColor = "#3a3a3a")}
            onMouseLeave={(e) => (e.currentTarget.style.borderColor = "#2e2e2e")}
            onMouseDown={(e) => (e.currentTarget.style.transform = "translateY(1px)")}
            onMouseUp={(e) => (e.currentTarget.style.transform = "translateY(0)")}
            onClick={() => setChoosingImportSource(true)}
            type="button"
            title="Choose where to import your clients from"
            aria-haspopup="dialog"
            aria-expanded={choosingImportSource}
          >
            Import clients
          </button>

          <button
            style={actionBtnStyle}
            onMouseEnter={(e) => (e.currentTarget.style.borderColor = "#3a3a3a")}
            onMouseLeave={(e) => (e.currentTarget.style.borderColor = "#2e2e2e")}
            onMouseDown={(e) => (e.currentTarget.style.transform = "translateY(1px)")}
            onMouseUp={(e) => (e.currentTarget.style.transform = "translateY(0)")}
            onClick={onAddLead}
            type="button"
          >
            {!leads.length && !loading && !unavailable(clientFeed) ? "Add your first client" : "Add client"}
          </button>
        </div>
      </div>

      {!loading && !unavailable(clientFeed) && !unavailable(appointmentFeed) && (leads.length > 0 || attentionOnly) && (
        <button style={actionBtnStyle} onClick={() => {
          setSearch("");
          if (attentionOnly) onShowAll?.();
          else onAttention?.();
        }}>
          Needs attention ({attention.length}){attentionOnly ? " · Show all clients" : ""}
        </button>
      )}
      <div style={{ width: "100%", marginTop: 0 }}>
        {loading && (
          <div style={{ color: UI.SUB, padding: 28, textAlign: "center" }}>
            Loading clients...
          </div>
        )}

        {!loading && !unavailable(clientFeed) && filteredLeads.length === 0 && (
          <div style={{ color: UI.SUB, padding: 28, textAlign: "center" }}>
            {search ? <>No matching clients. <button style={actionBtnStyle} onClick={() => setSearch("")}>Clear search</button></>
              : attentionOnly ? "No clients need attention."
              : "Add a client to track bookings, messages and follow-ups."}
          </div>
        )}

        {!loading && !unavailable(clientFeed) &&
          filteredLeads.map((lead) => {
            const active = drawerLead?.id === lead.id;

            const { status, last } = activity.get(lead);
            const badgeColor =
              !last ? UI.BADGE_WARN : status === "cold"
                ? UI.BADGE_COLD
                : status === "warning"
                ? UI.BADGE_WARN
                : UI.BADGE_OK;

            return (
              <div
                key={lead.id}
                className="lead-row"
                role="button"
                tabIndex={0}
                onClick={() => setDrawerLead(lead)}
                onKeyDown={(e) => {
                  if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                    e.preventDefault();
                    setDrawerLead(lead);
                  }
                }}
                style={{
                  display: "flex",
                  alignItems: "center",
                  padding: "14px 16px",
                  borderBottom: `1px solid ${UI.BORDER}`,
                  background: active ? UI.HOVER : "transparent",
                  cursor: "pointer",
                  transition: "background .12s ease",
                }}
                onMouseEnter={(e) => (e.currentTarget.style.background = UI.HOVER)}
                onMouseLeave={(e) =>
                  (e.currentTarget.style.background = active ? UI.HOVER : "transparent")
                }
              >
                {/* Avatar */}
                <div
                  style={{
                    width: 42,
                    height: 42,
                    background: UI.CARD,
                    border: `1px solid ${UI.BORDER}`,
                    borderRadius: 12,
                    fontWeight: 900,
                    color: "#c6cbd0",
                    fontSize: 16,
                    display: "grid",
                    placeItems: "center",
                    marginRight: 14,
                  }}
                >
                  {(lead.name || lead.email || "??").slice(0, 2).toUpperCase()}
                </div>

                {/* Name + email */}
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div
                    style={{
                      color: UI.TEXT,
                      fontWeight: 800,
                      fontSize: 16,
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                    }}
                  >
                    {lead.name || lead.email}
                  </div>
                  <div
                    style={{
                      fontSize: 13,
                      color: UI.SUB,
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      marginTop: 2,
                    }}
                  >
                    {lead.email || lead.phone}
                  </div>
                </div>

                {/* Right: status + quick action */}
                <div className="lead-row-actions" style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <div
                    style={{
                      background: badgeColor,
                      color: "#1b1b1b",
                      fontWeight: 900,
                      fontSize: 13,
                      borderRadius: 999,
                      padding: "6px 14px",
                      minWidth: 82,
                      textAlign: "center",
                    }}
                  >
                    {!last ? "No contact yet" : status === "cold"
                      ? "Overdue"
                      : status === "warning"
                      ? "Follow Up"
                      : "Active"}
                  </div>

                  {(status === "cold" || status === "warning") && (
                    <button
                      style={{
                        background: UI.ACCENT,
                        color: "#132218",
                        fontWeight: 900,
                        border: "none",
                        borderRadius: 999,
                        padding: "6px 12px",
                        minHeight: 44,
                        fontSize: 13,
                        cursor: "pointer",
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (onContactedLead) onContactedLead(lead);
                      }}
                      title="Mark this client as contacted"
                    >
                      Mark as contacted
                    </button>
                  )}
                </div>
              </div>
            );
          })}
      </div>

      <ImportSourceChooser open={choosingImportSource} onClose={() => setChoosingImportSource(false)} onSelect={handleImportSource} />

      {/* Drawer */}
      {drawerLead && (
        <LeadDrawer
          key={drawerLead.email || drawerLead.id}
          lead={drawerLead}
          status={drawerActivity && (drawerActivity.last ? drawerActivity.status : "new")}
          onClose={() => setDrawerLead(null)}
          onEdit={() => {
            setDrawerLead(null);
            onEditLead(drawerLead);
          }}
          onDelete={async () => {
            const deleted = await onDeleteLead(drawerLead.id);
            if (deleted) setDrawerLead(null);
          }}
          onContacted={() => {
            setDrawerLead(null);
            if (onContactedLead) onContactedLead(drawerLead);
          }}
          onUpdateLead={onUpdateLead}
          onEmailPermissionChange={onEmailPermissionChange}
          user={user}
        />
      )}
    </div>
  );
}
