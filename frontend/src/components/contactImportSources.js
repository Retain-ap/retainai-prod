// Shared by the source chooser and the import page so each choice opens its guide.
// `ways` are written as sentences: people follow them on a phone, one step at a time.
export const SOURCES = [
  {
    key: "apple", label: "Apple Contacts", detail: "iPhone, Mac or iCloud", group: "Contacts & spreadsheets", file: ".vcf",
    ways: [
      { on: "iPhone", steps: "Open Contacts and tap Lists. Touch and hold a list, choose Export, then save the file to Files." },
      { on: "Mac", steps: "Open Contacts and select the contacts. In the File menu, choose Export, then Export vCard." },
      { on: "iCloud.com", steps: "Open Contacts and select the contacts. Open the menu with three dots and choose Export vCard." },
    ],
  },
  {
    key: "google", label: "Google Contacts", detail: "Connect Google or upload an export", group: "Contacts & spreadsheets", file: ".csv or .vcf",
    ways: [{ steps: "Connect Google below to import directly, or export Google CSV or vCard from contacts.google.com and upload it here." }],
  },
  {
    key: "whatsapp", label: "WhatsApp contacts", detail: "From your phone's address book", group: "Contacts & spreadsheets", file: ".vcf",
    ways: [{ steps: "WhatsApp uses your phone's address book and has no contact export of its own. Export your phone contacts as a vCard (.vcf), or share one contact card from WhatsApp as a .vcf. Chats and messages are never imported." }],
  },
  {
    key: "android", label: "Android Contacts", detail: "Upload a vCard contact export", group: "Contacts & spreadsheets", file: ".vcf",
    ways: [{ steps: "In your phone's Contacts app, open Settings, choose Export and save a .vcf file. Menu names vary by phone. Upload that contact file here." }],
  },
  {
    key: "outlook", label: "Outlook / Microsoft People", detail: "Upload your contact export", group: "Contacts & spreadsheets", file: ".csv or .vcf",
    ways: [
      { on: "Outlook.com", steps: "Open People, choose Manage contacts, then Export contacts." },
      { on: "Outlook desktop", steps: "In the File menu, choose Open & Export, then Import/Export. Choose Export to a file, then CSV." },
    ],
  },
  {
    key: "sheets", label: "Google Sheets", detail: "Download your sheet as CSV", group: "Contacts & spreadsheets", file: ".csv",
    ways: [{ steps: "Open the tab containing your contacts. In the File menu, choose Download, then Comma-separated values (.csv). Put column names in the first row. Each contact needs an email or a phone number." }],
  },
  {
    key: "excel", label: "Microsoft Excel", detail: "Save your workbook as CSV", group: "Contacts & spreadsheets", file: ".csv",
    ways: [{ steps: "Open the worksheet containing your contacts. In the File menu, choose Save As, then CSV UTF-8 (.csv). Put column names in the first row. Each contact needs an email or a phone number. Upload the CSV, not the .xlsx workbook." }],
  },
  {
    key: "hubspot", label: "HubSpot", detail: "Upload a contact CSV export", group: "CRMs", file: ".csv",
    ways: [{ steps: "Open Contacts and choose a view. Choose Export, then CSV." }],
  },
  {
    key: "salesforce", label: "Salesforce", detail: "Upload a contact report as CSV", group: "CRMs", file: ".csv",
    ways: [{ steps: "Run a Contacts report. Choose Export, then Details only, then CSV. Admins can also use Data Export." }],
  },
  {
    key: "pipedrive", label: "Pipedrive", detail: "Upload your People export", group: "CRMs", file: ".csv",
    ways: [{ steps: "Open Contacts, then People. Open the menu with three dots and choose Export filter results, then CSV." }],
  },
  {
    key: "zoho", label: "Zoho CRM", detail: "Upload a contact CSV export", group: "CRMs", file: ".csv",
    ways: [{ steps: "Open Setup, then Data Administration, then Export. Choose Contacts, then CSV." }],
  },
  {
    key: "other", label: "Another service or file", detail: "Any CSV spreadsheet or vCard", group: "Contacts & spreadsheets", file: ".csv or .vcf",
    ways: [{ steps: "Export contacts from your service as CSV or vCard (.vcf). For a spreadsheet, save as CSV with column names in the first row. Each contact needs an email or a phone number." }],
  },
];

export function importSourcePath(source) {
  return SOURCES.some(item => item.key === source)
    ? `/app/import?source=${encodeURIComponent(source)}`
    : "/app/import";
}
