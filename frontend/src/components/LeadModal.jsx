// src/components/LeadModal.jsx

import { isPlaceholder, withoutPlaceholder } from "./contactEmail";
import React, { useState } from "react";
import { FocusTrap } from "@headlessui/react";
import Tags from "./Tags";
import { QRCodeSVG } from "qrcode.react";

import { contactUpdates } from "./contactUpdates";

export default function LeadModal({ lead: contact, tags, onClose, onSave }) {
  const lead = withoutPlaceholder(contact);
  const [name, setName] = useState(lead?.name || "");
  const [email, setEmail] = useState(lead?.email || "");
  const [phone, setPhone] = useState(lead?.phone || "");
  const [birthday, setBirthday] = useState(lead?.birthday ? lead.birthday.slice(0, 10) : "");
  const [leadTags, setLeadTags] = useState(lead?.tags || []);
  const [savedUpdates, setUpdates] = useState(Array.isArray(lead?.updates) ? lead.updates : []);
  const updates = contactUpdates({ ...lead, updates: savedUpdates });
  const [showUpdateModal, setShowUpdateModal] = useState(false);
  const [newUpdateText, setNewUpdateText] = useState("");

  function handleSave() {
    onSave({
      ...(lead || {}),
      name,
      email,
      phone,
      birthday: birthday || undefined,
      tags: leadTags,
      ...(!lead && { createdAt: new Date().toISOString() }),
      updates: savedUpdates,
    });
  }

  function handleSaveUpdate() {
    if (!newUpdateText.trim()) return;
    const update = {
      id: window.crypto?.randomUUID?.() || `note_${Date.now()}_${Math.random()}`,
      type: "note",
      text: newUpdateText.trim(),
      date: new Date().toISOString(),
      author: "user",
    };
    setUpdates(prev => [...prev, update]);
    setShowUpdateModal(false);
    setNewUpdateText("");
  }

  function closeUpdateModal() {
    setShowUpdateModal(false);
    setNewUpdateText("");
  }

  // --- KEY: Responsive, scrollable modal ---
  return (
    <FocusTrap
      as="div"
      onKeyDown={e => {
        if (e.key !== "Escape") return;
        if (showUpdateModal) closeUpdateModal();
        else onClose?.();
      }}
      style={{
        position: "fixed",
        left: 0,
        top: 0,
        zIndex: 1100,
        width: "100vw",
        height: "100vh",
        background: "#191b1eb9",
        display: "flex",
        alignItems: "center",
        justifyContent: "center"
      }}
      onClick={onClose}
    >
      {/* Add Update Modal */}
      {showUpdateModal && (
        <div
          role="presentation"
          style={{
            position: "fixed",
            left: 0,
            top: 0,
            zIndex: 1101,
            width: "100vw",
            height: "100vh",
            background: "#232324cc",
            display: "flex",
            alignItems: "center",
            justifyContent: "center"
          }}
          onClick={e => { e.stopPropagation(); closeUpdateModal(); }}
        >
          <FocusTrap
            as="div"
            role="dialog"
            aria-modal="true"
            aria-label="Add Update"
            style={{
              background: "#232324",
              borderRadius: 13,
              boxSizing: "border-box",
              maxWidth: 410,
              boxShadow: "0 2px 16px #000c",
              padding: "28px 33px",
              display: "flex",
              flexDirection: "column",
              gap: 13,
              width: "100%",
              position: "relative",
              color: "#eee"
            }}
            onClick={e => e.stopPropagation()}
          >
            <h3 style={{ margin: "0 0 12px 0", fontWeight: 700 }}>
              Add Update
            </h3>
            <textarea
              aria-label="Update"
              placeholder="Write an update…"
              value={newUpdateText}
              onChange={e => setNewUpdateText(e.target.value)}
              style={{
                padding: "10px",
                fontSize: "1.07em",
                minHeight: 55,
                border: "1.2px solid #303236",
                borderRadius: 7,
                background: "#202124",
                color: "#fff",
                resize: "vertical",
              }}
            />
            <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
              <button
                type="button"
                style={{
                  background: "#353638",
                  color: "#fff",
                  fontWeight: 600,
                  border: "none",
                  borderRadius: 7,
                  minHeight: 44,
                  padding: "10px 22px",
                  cursor: "pointer",
                  fontSize: "1em",
                }}
                onClick={handleSaveUpdate}
              >
                Save Update
              </button>
              <button
                type="button"
                style={{
                  background: "#29292c",
                  color: "#aaa",
                  fontWeight: 600,
                  border: "none",
                  borderRadius: 7,
                  minHeight: 44,
                  padding: "10px 22px",
                  cursor: "pointer",
                  fontSize: "1em",
                }}
                onClick={closeUpdateModal}
              >
                Cancel
              </button>
            </div>
          </FocusTrap>
        </div>
      )}

      {/* Main Lead Modal - key: maxHeight, scrollable, always centered */}
      <form
        role="dialog"
        aria-modal="true"
        aria-label={lead ? "Edit client" : "Add client"}
        style={{
          background: "#232324",
          borderRadius: 14,
          minWidth: 320,
          maxWidth: 410,
          boxShadow: "0 8px 40px #000b",
          margin: "40px 0",
          width: "100%",
          display: "flex",
          flexDirection: "column",
          color: "#eee",
          border: "1.5px solid #292929",
          position: "relative",
          maxHeight: "calc(100vh - 80px)",
          overflowY: "auto",
        }}
        onClick={e => e.stopPropagation()}
        onSubmit={e => {
          e.preventDefault();
          handleSave();
        }}
      >
        {/* Close "X" */}
        <button
          type="button"
          onClick={onClose}
          style={{
            position: "absolute",
            minWidth: 44,
            minHeight: 44,
            right: 18,
            top: 16,
            background: "none",
            border: "none",
            fontSize: 23,
            color: "#aaa",
            cursor: "pointer",
            zIndex: 2,
            fontWeight: 800
          }}
          aria-label="Close"
        >×</button>
        <div style={{ padding: "20px 28px 10px 28px" }}>
          <h2 style={{
            margin: "0 0 15px 0",
            fontWeight: 700,
            color: "#fff",
            fontSize: 22,
            letterSpacing: 0.01,
            lineHeight: 1.22
          }}>
            {lead ? "Edit client" : "Add client"}
          </h2>
          {/* Fields */}
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <input
              required={!lead || Boolean(lead.name)}
              value={name}
              placeholder="Full Name"
              aria-label="Full Name"
              style={{
                minHeight: 44,
                padding: "10px",
                fontSize: "1.02em",
                border: "1.2px solid #313336",
                borderRadius: 7,
                background: "#242529",
                color: "#eee",
              }}
              onChange={e => setName(e.target.value)}
            />
            <input
              required={!phone.trim()}
              type="email"
              aria-label="Email"
              value={email}
              placeholder="Email"
              style={{
                minHeight: 44,
                padding: "10px",
                fontSize: "1.02em",
                border: "1.2px solid #313336",
                borderRadius: 7,
                background: "#242529",
                color: "#eee",
              }}
              onChange={e => {
                e.target.setCustomValidity(isPlaceholder(e.target.value) ? "Enter a real email address or use a phone number." : "");
                setEmail(e.target.value);
              }}
            />
            <input
              type="tel"
              aria-label="Phone Number"
              required={!email.trim()}
              pattern={email.trim() ? undefined : "(?:[^0-9]*[0-9]){7,}[^0-9]*"}
              title="Enter a phone number with at least 7 digits."
              value={phone}
              placeholder="Phone Number"
              style={{
                minHeight: 44,
                padding: "10px",
                fontSize: "1.02em",
                border: "1.2px solid #313336",
                borderRadius: 7,
                background: "#242529",
                color: "#eee",
              }}
              onChange={e => setPhone(e.target.value)}
            />
            <small style={{ color: "#aaa" }}>Add an email, a phone number or both.</small>
            <label style={{ display: "grid", gap: 6, color: "#aaa", fontSize: 14 }}>Birthday (optional)
            <input
              type="date"
              value={birthday}
              onChange={e => setBirthday(e.target.value)}
              style={{
                minHeight: 44,
                padding: "10px",
                fontSize: "1.02em",
                border: "1.2px solid #313336",
                borderRadius: 7,
                background: "#242529",
                color: "#eee",
              }}
            />
            </label>
            {/* Tags */}
            <Tags
              tags={tags}
              selected={leadTags}
              onChange={setLeadTags}
              placeholder="Tags..."
            />
          </div>
          {/* Timeline */}
          <div style={{
            margin: "16px 0 0 0",
            background: "#29292c",
            borderRadius: 8,
            padding: "11px 13px",
            minHeight: 48,
            maxHeight: 170,
            overflowY: "auto",
          }}>
            <div style={{
              color: "#bbb",
              fontWeight: 700,
              fontSize: 15,
              marginBottom: 4
            }}>Timeline</div>
            {updates.length === 0 && <div style={{ color: "#888", fontStyle: "italic" }}>No updates yet.</div>}
            {updates.map((u, i) => (
              <div key={i} style={{
                marginBottom: 10,
                paddingBottom: 7,
                borderBottom: i !== updates.length - 1 ? "1px solid #232323" : "none"
              }}>
                <div style={{ fontSize: 13, color: "#999", fontWeight: 700 }}>
                  {u.type === "note" && "Note"}
                  {u.type === "ai" && "AI"}
                  <span style={{ color: "#aaa", fontWeight: 400, marginLeft: 6 }}>
                    {u.date ? new Date(u.date).toLocaleString() : ""}
                  </span>
                </div>
                {u.type === "note" && <div style={{ color: "#eee" }}>{u.text}</div>}
                {u.type === "ai" && (
                  <div style={{ color: "#1bc982" }}>
                    <strong>AI Suggestion:</strong> {u.text}
                  </div>
                )}
              </div>
            ))}
          </div>
          {/* Add update buttons */}
          <div style={{ display: "flex", gap: 10, marginTop: 7 }}>
            <button
              type="button"
              style={{
                background: "#353638",
                color: "#fff",
                fontWeight: 600,
                border: "none",
                borderRadius: 7,
                minHeight: 44,
                padding: "8px 17px",
                cursor: "pointer",
                fontSize: "1em",
              }}
              onClick={() => setShowUpdateModal(true)}
            >
              + Add Update
            </button>
          </div>
          {/* Call QR code if phone provided */}
          {phone && (
            <div style={{ textAlign: "center", marginTop: 25 }}>
              <div style={{ fontWeight: 600, color: "#bbb", marginBottom: 9 }}>Scan to call on your phone:</div>
              <div style={{ display: "flex", justifyContent: "center", marginBottom: 8 }}>
                <QRCodeSVG value={`tel:${phone}`} size={110} fgColor="#1bc982" />
              </div>
              <div style={{ color: "#888", fontSize: 12 }}>Or use your computer with calling software (like Skype or Teams) or just dial {phone}</div>
            </div>
          )}
        </div>
        {/* Save/Cancel buttons */}
        <div style={{
          display: "flex",
          gap: 12,
          marginTop: 15,
          justifyContent: "flex-end",
          padding: "0 26px"
        }}>
          <button
            type="submit"
            style={{
              background: "#1bc982",
              color: "#232323",
              fontWeight: 600,
              border: "none",
              borderRadius: 7,
              minHeight: 44,
              padding: "10px 22px",
              cursor: "pointer",
              fontSize: "1em",
            }}
          >
            Save
          </button>
          <button
            type="button"
            onClick={onClose}
            style={{
              background: "#353638",
              color: "#fff",
              fontWeight: 600,
              border: "none",
              borderRadius: 7,
              minHeight: 44,
              padding: "10px 22px",
              cursor: "pointer",
              fontSize: "1em",
            }}
          >
            Cancel
          </button>
        </div>
      </form>
    </FocusTrap>
  );
}
