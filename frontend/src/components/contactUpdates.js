// Older contacts may have both an updates list and separate visit text.
// Keep that text visible without copying it into every profile save.
export function contactUpdates(lead) {
  const updates = Array.isArray(lead?.updates) ? lead.updates : [];
  const notes = Array.isArray(lead?.notes) ? lead.notes : [lead?.notes];
  const legacy = notes.map(note => typeof note === "string"
    ? { type: "note", text: note, date: lead?.last_appointment_note_at || lead?.createdAt || lead?.created_at }
    : note
  ).filter(note => note?.text && !updates.some(item => item.text === note.text));
  return [...legacy, ...updates].map(item => {
    if (item?.type !== "voice") return item;
    const text = [item.text, item.transcript].find(value =>
      value?.trim() && value.trim() !== "Voice note transcribed (demo)."
    );
    return text ? { ...item, type: "note", text } : null;
  }).filter(Boolean);
}
