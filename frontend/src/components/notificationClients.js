export function namedNotifications(notifications, leads) {
  const names = new Map();
  for (const client of leads) {
    const name = client.name || [client.first_name, client.last_name].filter(Boolean).join(" ");
    if (!name) continue;
    // An imported name or address can be a number.
    if (client.id) names.set(String(client.id), String(name));
    if (client.email) names.set(String(client.email).trim().toLowerCase(), String(name));
  }
  return notifications.map(row => {
    const name = names.get(String(row.lead_id || row.leadId)) ||
      names.get(String(row.lead_email || row.leadEmail || row.email || "").trim().toLowerCase()) ||
      row.lead_full_name || row.lead_name || row.leadName || [row.lead_first_name, row.lead_last_name].filter(Boolean).join(" ");
    const address = String(row.lead_email || "");
    const message = name && row.channel === "appointment" && address && row.message?.startsWith(address)
      ? name + row.message.slice(address.length) : row.message;
    return { ...row, lead_name: name, message };
  });
}
