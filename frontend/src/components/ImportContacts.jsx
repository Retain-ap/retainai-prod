import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LuUndo2, LuUpload } from "react-icons/lu";
import { apiUrl } from "../apiBase";
import { prefersCalm } from "../motion";
import "./product-system.css";
import "./ImportContacts.css";
import CalendlyBookingsCard from "./CalendlyBookingsCard";
import SquareBookingsCard from "./SquareBookingsCard";
import TabMarker from "./TabMarker";
import { SOURCES } from "./contactImportSources";

export const FIELDS = [
  ["name", "Full name"], ["first_name", "First name"], ["last_name", "Last name"],
  ["email", "Email"], ["phone", "Phone / WhatsApp"], ["company", "Company"],
  ["title", "Job title"], ["notes", "Notes"], ["birthday", "Birthday"],
];

const STATUS = {
  imported: ["New", "active"], updated: ["Update", ""], merged: ["Fill blanks", ""],
  skipped: ["Skip", "import-skip"], invalid: ["Needs fixing", "past_due"],
};
const FILTERS = [["all", "All"], ["ready", "Will import"], ["skipped", "Skipped"], ["invalid", "Needs fixing"]];
const REASONS = {
  not_selected: "Not selected", duplicate_in_file: "Appears earlier in this file",
  already_in_crm: "Already in RetainAI", identity_conflict: "Email and phone belong to different contacts", missing_email_or_phone: "No valid email or phone",
  invalid_email: "Email is not valid", invalid_phone: "Phone number is not valid",
  invalid_birthday: "Birthday not recognised (use YYYY-MM-DD); this birthday was skipped",
};
const ROW_LIMIT = 200;
const LEFT_OUT_NAMED = 6;
// "Last visit", "Last Appt", "Date of last service": what a due date is worked out from.
const ABOUT_VISITS = /\b(visits?|visited|appointments?|appts?|last (service|booking|seen))\b/i;

async function request(path, options = {}, userEmail = "") {
  const response = await fetch(apiUrl(path), {
    credentials: "include", ...options,
    headers: { Accept: "application/json", ...(userEmail ? { "X-User-Email": userEmail } : {}), ...(options.headers || {}) },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Import request failed (${response.status})`);
  return data;
}

function rowName(row, outcome, mapping) {
  const raw = row?.raw || {};
  const pick = (field) => (mapping[field] ? String(raw[mapping[field]] || "").trim() : "");
  return outcome?.contact?.name || pick("name") || [pick("first_name"), pick("last_name")].filter(Boolean).join(" ") || "No name";
}

function reasonText(reasons, code) {
  return code ? (reasons?.[code] || REASONS[code] || code) : "";
}

/** Bring something into view without hiding it under the phone's header (see scroll-margin in the CSS). */
function reveal(element, block = "nearest") {
  element?.scrollIntoView?.({ behavior: prefersCalm() ? "auto" : "smooth", block });
}

export default function ImportContacts(props) {
  const identity = String(props.user?.org_id || props.user?.email || "").toLowerCase();
  return <ImportWorkspace key={identity} {...props} />;
}

function ImportWorkspace({ user, focusGoogle = false, initialSource = "apple" }) {
  const userEmail = useMemo(() => String(user?.org_id || user?.email || "").toLowerCase(), [user]);
  const inputRef = useRef(null);
  const popupRef = useRef(null);
  const popupTimer = useRef(null);
  const googleCardRef = useRef(null);
  const reviewRef = useRef(null);
  const newsRef = useRef(null);
  const planSeq = useRef(0);
  const refreshSeq = useRef(0);
  const mounted = useRef(false);
  const operation = useRef(null);
  const dirty = useRef(false);
  const [file, setFile] = useState(null);
  const [dragging, setDragging] = useState(false);
  const [guide, setGuide] = useState("apple");
  const [preview, setPreview] = useState(null);
  const [rows, setRows] = useState([]);
  const [mapping, setMapping] = useState({});
  const [countryCode, setCountryCode] = useState("+1");
  const [duplicateMode, setDuplicateMode] = useState("skip");
  const [tag, setTag] = useState("Imported");
  const [plan, setPlan] = useState(null);
  const [lastOutcomes, setLastOutcomes] = useState([]);
  const [planning, setPlanning] = useState(false);
  const [reviewError, setReviewError] = useState("");
  const [reviewAttempt, setReviewAttempt] = useState(0);
  const [filter, setFilter] = useState("all");
  const [result, setResult] = useState(null);
  const [googleResult, setGoogleResult] = useState(null);
  const [undoResult, setUndoResult] = useState(null);
  const [history, setHistory] = useState([]);
  const [google, setGoogle] = useState(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      operation.current = null;
      planSeq.current += 1;
      refreshSeq.current += 1;
      if (popupTimer.current) window.clearInterval(popupTimer.current);
    };
  }, []);

  function beginOperation(name) {
    if (!mounted.current || operation.current) return null;
    const token = {};
    operation.current = token;
    setBusy(name);
    return token;
  }
  function currentOperation(token) { return mounted.current && operation.current === token; }
  function finishOperation(token) {
    if (!currentOperation(token)) return;
    operation.current = null;
    setBusy("");
  }
  function contactsChanged() {
    // A submitted write can finish after navigating away. Only its workspace should reload.
    window.dispatchEvent(new CustomEvent("leads:changed", { detail: { workspaceEmail: userEmail } }));
  }

  useEffect(() => {
    setGuide(SOURCES.some(item => item.key === initialSource) ? initialSource : "apple");
  }, [initialSource]);

  const refresh = useCallback(async () => {
    if (!userEmail || !mounted.current) return;
    const sequence = ++refreshSeq.current;
    const [historyData, googleData] = await Promise.all([
      request("import/history", {}, userEmail).catch(() => ({ imports: [] })),
      request(`google/status?userEmail=${encodeURIComponent(userEmail)}`, {}, userEmail).catch(() => null),
    ]);
    if (!mounted.current || sequence !== refreshSeq.current) return;
    setHistory(historyData.imports || []);
    setGoogle(googleData);
  }, [userEmail]);

  useEffect(() => { refresh(); }, [refresh]);

  useEffect(() => {
    if (!focusGoogle) return undefined;
    const timer = window.setTimeout(() => {
      reveal(googleCardRef.current, "center");
      googleCardRef.current?.focus({ preventScroll: true });
    }, 100);
    return () => window.clearTimeout(timer);
  }, [focusGoogle]);

  // The review opens above the upload, and results and problems appear at the
  // top: bring them into view, and keep the keyboard there when the control
  // that was pressed has gone.
  useEffect(() => {
    if (!preview) return;
    reveal(reviewRef.current, "start");
    reviewRef.current?.focus({ preventScroll: true });
  }, [preview]);
  useEffect(() => {
    if (!error && !result && !googleResult && !undoResult) return;
    reveal(newsRef.current);
    if (!document.activeElement || document.activeElement === document.body) newsRef.current?.focus({ preventScroll: true });
  }, [error, result, googleResult, undoResult]);

  const hasChannel = Boolean(mapping.email || mapping.phone);
  const payload = useCallback((extra = {}) => ({
    rows, mapping, country_code: countryCode, duplicate_mode: duplicateMode, tag,
    source: preview?.format || "csv", file_name: file?.name, ...extra,
  }), [rows, mapping, countryCode, duplicateMode, tag, preview, file]);

  // Recount on the server whenever the mapping, options or selection change,
  // so the review always shows exactly what the import will do.
  useEffect(() => {
    if (!preview || !dirty.current) return undefined;
    const seq = ++planSeq.current;
    setPlan(null);
    setReviewError("");
    if (!hasChannel) { setPlanning(false); return undefined; }
    setPlanning(true);
    const timer = window.setTimeout(async () => {
      try {
        const data = await request("import/file/commit", {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload({ dry_run: true })),
        }, userEmail);
        if (seq === planSeq.current) {
          setPlan({ sequence: seq, summary: data.summary, outcomes: data.outcomes || [] });
          setLastOutcomes(data.outcomes || []);
        }
      } catch (err) {
        if (seq === planSeq.current) setReviewError(err.message);
      } finally {
        if (seq === planSeq.current) setPlanning(false);
      }
    }, 400);
    return () => window.clearTimeout(timer);
  }, [preview, hasChannel, payload, userEmail, reviewAttempt]);

  function invalidateReview() {
    // Invalidate synchronously: an old response or click cannot reuse this plan
    // while React is applying the edited inputs and scheduling their recount.
    planSeq.current += 1;
    setPlan(null); setReviewError(""); setPlanning(true);
    setReviewAttempt((value) => value + 1);
  }

  function edited(setter) {
    return (value) => {
      if (!mounted.current || operation.current) return;
      dirty.current = true;
      invalidateReview();
      setter(value);
    };
  }

  function retryReview() {
    if (!mounted.current || operation.current || !preview || !hasChannel) return;
    invalidateReview();
  }

  function clearPreview() {
    planSeq.current += 1;
    dirty.current = false;
    setPreview(null); setRows([]); setPlan(null); setLastOutcomes([]); setPlanning(false); setReviewError(""); setFile(null);
  }

  async function createPreview(selected) {
    if (!selected) return;
    const token = beginOperation("preview");
    if (!token) return;
    clearPreview();
    setFile(selected); setError(""); setResult(null); setGoogleResult(null); setUndoResult(null); setFilter("all");
    try {
      const form = new FormData(); form.append("file", selected);
      const data = await request("import/file/preview", { method: "POST", body: form }, userEmail);
      if (!currentOperation(token)) return;
      // The server preview uses these defaults; later edits trigger a recount.
      setCountryCode("+1"); setDuplicateMode("skip");
      setPreview(data); setRows(data.rows || []); setMapping(data.mapping || {});
      setPlan({ sequence: planSeq.current, summary: data.summary, outcomes: data.outcomes || [] });
      setLastOutcomes(data.outcomes || []);
    } catch (err) {
      if (currentOperation(token)) { setFile(null); setError(err.message); }
    } finally {
      if (currentOperation(token) && inputRef.current) inputRef.current.value = "";
      finishOperation(token);
    }
  }

  async function commit() {
    if (!plan || plan.sequence !== planSeq.current || !hasChannel || !ready || planning) return;
    const token = beginOperation("commit");
    if (!token) return;
    setError("");
    try {
      const data = await request("import/file/commit", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload()),
      }, userEmail);
      if (!currentOperation(token)) { contactsChanged(); return; }
      const problems = (data.outcomes || [])
        .filter((item) => item.status === "invalid" || (item.status === "skipped" && item.reason !== "not_selected") || (item.reason && item.status !== "skipped"))
        .map((item) => ({ ...item, name: rowName(rows[item.index], item, mapping) }));
      setResult({ summary: data.summary || {}, problems, reasons: preview?.reasons });
      clearPreview();
      await refresh();
      contactsChanged();
    } catch (err) { if (currentOperation(token)) setError(err.message); } finally { finishOperation(token); }
  }

  async function undo(id) {
    if (operation.current) return;
    if (!window.confirm("Undo this import? Contacts it added are removed and contacts it changed go back to how they were. Contacts edited since the import are kept as they are.")) return;
    const token = beginOperation(`undo:${id}`);
    if (!token) return;
    setError(""); setUndoResult(null);
    try {
      const data = await request(`import/${encodeURIComponent(id)}/undo`, { method: "POST" }, userEmail);
      if (!currentOperation(token)) { contactsChanged(); return; }
      setResult(null); setUndoResult(data);
      await refresh(); contactsChanged();
    } catch (err) { if (currentOperation(token)) setError(err.message); } finally { finishOperation(token); }
  }

  function connectGoogle() {
    if (!mounted.current || operation.current) return;
    const redirect = `${window.location.origin}/app/import`;
    popupRef.current = window.open(apiUrl(`google/authorize?userEmail=${encodeURIComponent(userEmail)}&redirect=${encodeURIComponent(redirect)}`), "google_contacts", "width=540,height=700");
    if (popupTimer.current) window.clearInterval(popupTimer.current);
    popupTimer.current = window.setInterval(() => { if (!popupRef.current || popupRef.current.closed) { window.clearInterval(popupTimer.current); popupTimer.current = null; refresh(); } }, 800);
  }

  async function importGoogle() {
    const token = beginOperation("google");
    if (!token) return;
    setError(""); setResult(null); setUndoResult(null);
    try {
      const data = await request("google/import-now", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ userEmail }) }, userEmail);
      if (!currentOperation(token)) { contactsChanged(); return; }
      setGoogleResult(data.summary || {}); await refresh(); contactsChanged();
    } catch (err) { if (currentOperation(token)) setError(err.message); } finally { finishOperation(token); }
  }

  async function disconnectGoogle() {
    const token = beginOperation("google-disconnect");
    if (!token) return;
    setError("");
    try {
      await request("google/disconnect", { method: "POST" }, userEmail);
      if (!currentOperation(token)) return;
      refreshSeq.current += 1;
      setGoogle((current) => ({ ...(current || {}), google_connected: false, has_refresh_token: false, sync_token_present: false }));
    } catch (err) { if (currentOperation(token)) setError(err.message); } finally { finishOperation(token); }
  }

  // While a recount runs the rows keep their last results, dimmed, so a filtered
  // list does not empty under the box that was just ticked. Importing waits.
  const outcomes = plan?.outcomes || (planning ? lastOutcomes : []);
  const summary = plan?.summary || {};
  const ready = (summary.imported || 0) + (summary.updated || 0) + (summary.merged || 0);
  const selectedCount = rows.filter((row) => row.selected !== false).length;
  const visible = rows
    .map((row, index) => ({ row, index, outcome: outcomes[index] }))
    .filter(({ outcome }) => {
      const status = outcome?.status;
      if (filter === "ready") return ["imported", "updated", "merged"].includes(status);
      if (filter === "skipped") return status === "skipped";
      if (filter === "invalid") return status === "invalid";
      return true;
    });
  const source = SOURCES.find((item) => item.key === guide) || SOURCES[0];
  // Columns with something in them that nothing on this page will save.
  const leftOut = (preview?.headers || []).filter((header) => !Object.values(mapping).includes(header) && rows.some((row) => row.raw?.[header]));

  const reviewed = preview && (preview.preset?.label || (preview.format === "vcard" ? "vCard" : "CSV"));

  return (
    <div className="product-page import-workspace">
      <header className="product-hero"><div><h1>Import contacts</h1><p>Bring contacts from your phone, email or another CRM. You review every row before anything is saved, and nothing is sent to the people you import.</p></div></header>

      <div className="import-news" ref={newsRef} tabIndex="-1">
        {error && <div className="ui-notice bad" role="alert"><span>{error}</span></div>}
        {undoResult && <div className="ui-notice good import-result" role="status">
          <span><strong>Import undone.</strong> Removed {undoResult.removed_contacts || 0}, restored {undoResult.restored_contacts || 0}.{undoResult.kept_contacts ? ` ${undoResult.kept_contacts} contact${undoResult.kept_contacts === 1 ? " was" : "s were"} changed after the import and kept as ${undoResult.kept_contacts === 1 ? "it is" : "they are"}.` : ""}</span>
          <button type="button" className="product-button quiet" onClick={() => setUndoResult(null)}>Dismiss</button>
          {undoResult.conflicts?.length > 0 && <details><summary>Kept contacts ({undoResult.conflicts.length})</summary><ul>{undoResult.conflicts.map((item) => <li key={item.id}>{item.name || "Unnamed contact"}</li>)}</ul></details>}
        </div>}
        {googleResult && <div className="ui-notice good" role="status"><span><strong>Google import complete.</strong> Added {googleResult.imported || 0}, updated {googleResult.merged || 0}, skipped {googleResult.skipped || 0}.</span></div>}
        {result && <ImportResult result={result} onClose={() => setResult(null)} />}
      </div>

      {preview && <section ref={reviewRef} tabIndex="-1" className="product-card import-preview" aria-label="Review import">
        <h2>Review {file?.name || "import"}</h2>
        <p className="product-card-copy">Read as {reviewed}. {preview.total_rows} contact{preview.total_rows === 1 ? "" : "s"}{preview.truncated ? ` (only the first ${preview.max_rows} are imported)` : ""}.</p>

        <div className="import-summary" aria-live="polite" data-testid="import-summary">
          {[["New", summary.imported], ["Update", (summary.updated || 0) + (summary.merged || 0)], ["Skip", summary.skipped], ["Needs fixing", summary.invalid]].map(([label, value]) => <div key={label}><strong>{planning ? "…" : plan ? value || 0 : "—"}</strong><span>{label}</span></div>)}
        </div>
        {reviewError && <div className="ui-notice bad" role="alert">
          <span>Review could not be updated. {reviewError} Retry the review before importing these contacts.</span>
          <button type="button" className="product-button" disabled={Boolean(busy) || planning || !hasChannel} onClick={retryReview}>Retry review</button>
        </div>}

        <h3>Match columns</h3>
        <div className="import-fields">{FIELDS.map(([key, label]) => <label key={key}><span>{label}</span><select className="product-input" disabled={Boolean(busy)} value={mapping[key] || ""} onChange={(event) => edited(setMapping)({ ...mapping, [key]: event.target.value })}><option value="">Not imported</option>{preview.headers.map((header) => <option key={header} value={header}>{header}</option>)}</select></label>)}</div>
        {leftOut.length > 0 && <p className="product-card-copy import-left-out">
          <strong>Not imported:</strong> {leftOut.slice(0, LEFT_OUT_NAMED).join(", ")}{leftOut.length > LEFT_OUT_NAMED ? ` and ${leftOut.length - LEFT_OUT_NAMED} more` : ""}.
          {leftOut.some((header) => ABOUT_VISITS.test(header)) ? " RetainAI works out who is past due from completed visits. After importing, add each client's last visit in Calendar as a booking on that day and mark it complete. No email is sent for a visit in the past." : ""}
        </p>}
        {!hasChannel && <div className="ui-notice bad" role="alert"><span>Match an Email or Phone column. Every contact needs one so it can be matched and reached.</span></div>}

        <h3>Options</h3>
        <div className="import-fields import-options">
          <label><span>Country code for local numbers</span><input className="product-input" disabled={Boolean(busy)} value={countryCode} inputMode="tel" onChange={(event) => edited(setCountryCode)(event.target.value)} /></label>
          <label><span>If a contact already exists</span><select className="product-input" disabled={Boolean(busy)} value={duplicateMode} onChange={(event) => edited(setDuplicateMode)(event.target.value)}><option value="skip">Skip it</option><option value="merge">Fill in its blank fields</option><option value="update">Replace with file values</option></select></label>
          <label><span>Tag imported contacts</span><input className="product-input" disabled={Boolean(busy)} value={tag} maxLength={80} onChange={(event) => edited(setTag)(event.target.value)} /></label>
        </div>
        <div className="ui-notice import-consent" role="note" data-testid="import-consent">
          <strong>Email consent</strong>
          <p>New contacts from this file are not marked as agreeing to email. RetainAI sends them no automated emails (follow-ups or birthday greetings) until you confirm consent on their profile. Existing contacts this import updates keep their current consent and automations. Nothing is sent when you import.</p>
        </div>

        <h3>Contacts in this file</h3>
        <div className="product-tabs" role="group" aria-label="Filter rows">
          <TabMarker active={filter} />
          {FILTERS.map(([key, label]) => <button key={key} type="button" className={`product-tab ${filter === key ? "active" : ""}`} aria-pressed={filter === key} onClick={() => setFilter(key)}>{label}</button>)}
        </div>
        <table className={`import-table ${planning ? "is-checking" : ""}`} aria-busy={planning}>
          <thead><tr>
            <th scope="col"><label className="import-check"><input type="checkbox" aria-label="Select all rows" disabled={Boolean(busy)} checked={rows.length > 0 && selectedCount === rows.length} ref={(box) => { if (box) box.indeterminate = selectedCount > 0 && selectedCount < rows.length; }} onChange={(event) => edited(setRows)(rows.map((row) => ({ ...row, selected: event.target.checked })))} /><span aria-hidden="true">Select all</span></label></th>
            <th scope="col">Name</th><th scope="col">Email</th><th scope="col">Phone</th><th scope="col">Result</th>
          </tr></thead>
          <tbody>{visible.slice(0, ROW_LIMIT).map(({ row, index, outcome }) => {
            const [label, tone] = STATUS[outcome?.status] || [];
            const raw = row.raw || {};
            const email = outcome?.contact?.email || (mapping.email && raw[mapping.email]);
            const phone = outcome?.contact?.phone || (mapping.phone && raw[mapping.phone]);
            return <tr key={index} className={row.selected === false ? "is-off" : undefined}>
              <td><label className="import-check"><input type="checkbox" aria-label={`Import row ${index + 1}`} disabled={Boolean(busy)} checked={row.selected !== false} onChange={() => edited(setRows)(rows.map((item, itemIndex) => (itemIndex === index ? { ...item, selected: item.selected === false } : item)))} /></label></td>
              <td>{rowName(row, outcome, mapping)}</td>
              <td className={email ? undefined : "import-none"}>{email || "No email"}</td>
              <td className={phone ? undefined : "import-none"}>{phone || "No phone"}</td>
              <td>{label && <span className={`status-pill ${tone}`}>{label}</span>}{outcome?.reason && <small className="import-reason">{reasonText(preview.reasons, outcome.reason)}</small>}</td>
            </tr>;
          })}</tbody>
        </table>
        {visible.length > ROW_LIMIT && <p className="product-card-copy">Showing the first {ROW_LIMIT} of {visible.length} rows. Every selected row is processed.</p>}
        {!visible.length && <p className="product-card-copy import-no-rows">No rows match this filter.</p>}
        <div className="owner-account-creator-actions">
          <button type="button" className="product-button" disabled={Boolean(busy)} onClick={() => { if (!operation.current) clearPreview(); }}>Cancel</button>
          <button type="button" className="product-button primary" disabled={!hasChannel || !ready || planning || Boolean(busy)} onClick={commit}>{busy === "commit" ? "Importing…" : `Import ${ready} contact${ready === 1 ? "" : "s"}`}</button>
        </div>
      </section>}

      <div className="import-grid">
        <section className="product-card">
          <h2>Upload a contact file</h2>
          <p className="product-card-copy">CSV or vCard (.vcf), up to 5 MB and 5,000 contacts.</p>
          <button type="button" className={`import-dropzone ${dragging ? "dragging" : ""}`} disabled={Boolean(busy)} onClick={() => inputRef.current?.click()} onDragOver={(event) => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={(event) => { event.preventDefault(); setDragging(false); createPreview(event.dataTransfer.files?.[0]); }}>
            <LuUpload aria-hidden="true" /><strong>{busy === "preview" ? "Reading file…" : file?.name || "Choose a .csv or .vcf file"}</strong><span className="import-drop-hint">or drop it here</span>
          </button>
          <input ref={inputRef} hidden type="file" data-testid="import-file" disabled={Boolean(busy)} accept=".csv,.tsv,.txt,.vcf,.vcard,text/csv,text/vcard,text/x-vcard" onChange={(event) => createPreview(event.target.files?.[0])} />
        </section>

        <section className="product-card">
          <h2>Where to get your file</h2>
          <p className="product-card-copy">Pick where your contacts are now.</p>
          <div className="import-sources" role="group" aria-label="Contact sources">
            {SOURCES.map((item) => <button key={item.key} type="button" className={`import-source ${guide === item.key ? "active" : ""}`} aria-pressed={guide === item.key} onClick={() => setGuide(item.key)}>{item.label}</button>)}
          </div>
          <div className="import-guide" aria-live="polite">
            <p className="import-guide-name">{source.label}</p>
            {source.ways.map((way) => <p key={way.on || source.key}>{way.on && <strong>{way.on}: </strong>}{way.steps}</p>)}
            <p className="import-guide-file">File type: {source.file}</p>
          </div>
        </section>
      </div>

      <section ref={googleCardRef} className={`product-card ${focusGoogle ? "google-import-focus" : ""}`} tabIndex="-1">
        <h2>Google Contacts</h2>
        <p className="product-card-copy">Import directly from your connected Google account.</p>
        <p className="import-google-state"><span className={`status-pill ${google?.google_connected ? "active" : ""}`}>{google?.google_connected ? "Connected" : "Not connected"}</span><span>{google?.leads_count || 0} client{google?.leads_count === 1 ? "" : "s"} in RetainAI</span></p>
        <div className="google-import-actions">
          <button type="button" className="product-button" onClick={google?.google_connected ? importGoogle : connectGoogle} disabled={Boolean(busy)}>{busy === "google" ? "Importing…" : google?.google_connected ? "Import latest contacts" : "Connect Google"}</button>
          {google?.google_connected ? <button type="button" className="product-button danger" onClick={disconnectGoogle} disabled={Boolean(busy)}>{busy === "google-disconnect" ? "Disconnecting…" : "Disconnect"}</button> : null}
        </div>
      </section>

      <CalendlyBookingsCard />

      <SquareBookingsCard />

      <section className="product-card">
        <h2>Recent imports</h2>
        <p className="product-card-copy">Undo removes the contacts a file import added and restores the ones it changed. Contacts edited since then are kept.</p>
        {history.length ? <div className="insight-list import-history">{history.map((item) => <div className="insight-row" key={item.id}>
          <div className="insight-row-main"><strong>{item.label}</strong><small>{importedAt(item.created_at)}. {item.summary?.imported || 0} added, {(item.summary?.updated || 0) + (item.summary?.merged || 0)} updated.</small></div>
          {item.undo_available === false ? <small className="import-reason">Undo isn't available for imports made before safe undo</small> : <button type="button" className="product-button" onClick={() => undo(item.id)} disabled={Boolean(busy)}><LuUndo2 aria-hidden="true" /> {busy === `undo:${item.id}` ? "Undoing…" : "Undo"}</button>}
        </div>)}</div> : <div className="owner-empty-state"><strong>No imports yet</strong>Your import report and undo option will appear here.</div>}
      </section>
    </div>
  );
}

function importedAt(seconds) {
  return new Date(seconds * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function ImportResult({ result, onClose }) {
  const { summary = {}, problems = [], reasons } = result;
  const updated = (summary.updated || 0) + (summary.merged || 0);
  return (
    <section className="ui-notice good import-result" role="status">
      <span>
        <strong>Import finished.</strong> Added {summary.imported || 0}, updated {updated}, skipped {summary.skipped || 0}, could not import {summary.invalid || 0}.
        {summary.warnings ? ` ${summary.warnings} saved without a value that was not valid.` : ""} Nothing was sent to these contacts.
      </span>
      <button type="button" className="product-button quiet" onClick={onClose}>Dismiss</button>
      {problems.length > 0 && <details>
        <summary>Rows to check ({problems.length})</summary>
        <ul>{problems.slice(0, 100).map((item) => <li key={item.index}>Contact {item.index + 1}, {item.name}: {reasonText(reasons, item.reason) || item.status}</li>)}</ul>
        {problems.length > 100 && <p>Showing the first 100.</p>}
      </details>}
    </section>
  );
}
