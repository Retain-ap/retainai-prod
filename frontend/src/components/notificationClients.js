export function namedNotifications(notifications, leads) {
  const names = new Map();
  for (const client of leads) {
    const name = client.name || [client.first_name, client.last_name].filter(Boolean).join(" ");
    if (!name) continue;
    if (client.id) names.set(String(client.id), name);
    if (client.email) names.set(client.email.trim().toLowerCase(), name);
  }
  return notifications.map(row => {
    const name = names.get(String(row.lead_id || row.leadId)) ||
      names.get(String(row.lead_email || row.leadEmail || row.email || "").trim().toLowerCase()) ||
      row.lead_full_name || row.lead_name || row.leadName || [row.lead_first_name, row.lead_last_name].filter(Boolean).join(" ");
    const message = name && row.channel === "appointment" && row.lead_email && row.message?.startsWith(row.lead_email)
      ? name + row.message.slice(row.lead_email.length) : row.message;
    return { ...row, lead_name: name, message };
  });
}
