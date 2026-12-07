import React, { useMemo, useRef, useState } from "react";
import { FaArrowRight, FaCheck, FaDownload, FaLock } from "react-icons/fa";
import { BOOKING_URL, MarketingFooter, MarketingNav } from "../components/LandingPage";
import {
  COLUMN_LABELS, DEFAULT_TICKET, MAX_FILE_BYTES, ScanError, detectColumns, detectDateOrder, detectMode, hasNumericDates, localToday, parseCsv,
  runScan, sampleBookingsCsv, winBackCsv,
} from "../lostRevenueScan";
import "./LostRevenueScan.css";
import { rememberScanForSignup, signupHrefFromScan } from "../scanHandoff";

const BUSINESS_TYPES = [
  ["Hair salon", "Hair salon"],
  ["Barbershop", "Barbershop"],
  ["Spa, nails, lashes or esthetics", "Spa, nails, lashes or esthetics"],
  ["Other service business", "Other service business (massage, physio, training, grooming…)"],
];
const SHOWN = 25;

const money = (value) => new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD", maximumFractionDigits: 0 }).format(value || 0);
const longDate = (key) => new Date(`${key}T00:00:00Z`).toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

export default function LostRevenueScan() {
  const [file, setFile] = useState(null);
  const [columns, setColumns] = useState(null);
  const [error, setError] = useState("");
  const [businessType, setBusinessType] = useState(BUSINESS_TYPES[0][0]);
  const [ticket, setTicket] = useState(String(DEFAULT_TICKET));
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef(null);
  const today = useMemo(() => localToday(), []);

  const load = (text, name) => {
    setError("");
    try {
      const parsed = parseCsv(text);
      if (!parsed.rows.length) throw new ScanError("The file has column names but no rows.");
      setFile({ ...parsed, name });
      setColumns(detectColumns(parsed.headers));
    } catch (exc) {
      setFile(null);
      setColumns(null);
      setError(exc instanceof ScanError ? exc.message : "This file could not be read. Save it as CSV and try again.");
    }
  };

  const readFile = (picked) => {
    if (!picked) return;
    if (picked.size > MAX_FILE_BYTES) { setError("That file is over 5 MB. Export a shorter date range (the last 2 years is plenty)."); return; }
    if (!/\.(csv|tsv|txt)$/i.test(picked.name)) { setError("Choose a CSV file. In Excel or Numbers, use File › Save As › CSV."); return; }
    const reader = new FileReader();
    reader.onload = () => load(String(reader.result || ""), picked.name);
    reader.onerror = () => setError("This file could not be read. Try exporting it again.");
    reader.readAsText(picked);
  };

  const scan = useMemo(() => {
    if (!file || !columns) return { result: null, problem: "" };
    try {
      return { result: runScan({ rows: file.rows, columns, today, businessType, averageTicket: Number(ticket) }), problem: "" };
    } catch (exc) {
      return { result: null, problem: exc instanceof ScanError ? exc.message : "Something in this file couldn't be scanned. Check the columns below." };
    }
  }, [file, columns, today, businessType, ticket]);
  const { result, problem } = scan;

  const download = () => {
    const blob = new Blob([`﻿${winBackCsv(result)}`], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "retainai-win-back-list.csv";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const mode = columns ? detectMode(columns) : "";
  const dateColumn = columns ? (mode === "customers" ? columns.lastVisit : columns.date) : "";
  const dateValues = file && dateColumn ? file.rows.map((row) => row[dateColumn]) : [];
  const showDateOrder = hasNumericDates(dateValues);
  const columnKeys = mode === "customers"
    ? ["client", "email", "phone", "lastVisit", "visits", "spend"]
    : ["client", "email", "phone", "date", "status", "amount"];

  return <div className="lp-page lrs-page">
    <a className="lp-skip" href="#main-content">Skip to content</a>
    <MarketingNav />
    <main id="main-content">
      <header className="lp-section lrs-hero">
        <div>
          <span className="lrs-eyebrow">Free lost revenue scan · no signup</span>
          <h1>Find the regulars who quietly <em>stopped coming back.</em></h1>
          <p>Drop in a bookings or customer export. In seconds you’ll see who is past their usual rhythm, what they were worth to you each year, and a win-back list you can download.</p>
          <p className="lrs-privacy"><FaLock aria-hidden="true" /> Your file never leaves this browser. Nothing is uploaded, stored or emailed.</p>
        </div>
        <figure className="lrs-preview" aria-label="Example of what the scan shows">
          <figcaption>Example result · sample salon</figcaption>
          <div className="lrs-preview-total"><span>Revenue at risk each year</span><b>$11,440</b></div>
          <ol>
            <li><span><b>Lily P.</b><small>usually every 4 weeks</small></span><em>23 days overdue</em></li>
            <li><span><b>Mia G.</b><small>usually every 4 weeks</small></span><em>56 days overdue</em></li>
            <li><span><b>Adam L.</b><small>usually every 7 weeks</small></span><em>128 days overdue</em></li>
          </ol>
          <small>Plus a win-back list you can download as a CSV.</small>
        </figure>
      </header>

      <section className="lp-section lrs-card" aria-labelledby="lrs-setup">
        <h2 id="lrs-setup">1. Tell us a little, then add your file</h2>
        <div className="lrs-fields">
          <label>Type of business
            <select value={businessType} onChange={(event) => setBusinessType(event.target.value)}>
              {BUSINESS_TYPES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label>Average visit price (C$), used if your file has no prices
            <input type="number" min="1" max="5000" inputMode="decimal" value={ticket} onChange={(event) => setTicket(event.target.value)} />
          </label>
        </div>
        <div
          className={`lrs-drop${dragging ? " is-dragging" : ""}`}
          onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => { event.preventDefault(); setDragging(false); readFile(event.dataTransfer.files?.[0]); }}
        >
          <p><b>Drop a CSV here</b> or choose one from your computer.</p>
          <div className="lrs-drop-actions">
            <button type="button" className="lp-primary-button" onClick={() => inputRef.current?.click()}>Choose a CSV file</button>
            <button type="button" className="lp-secondary-button" onClick={() => load(sampleBookingsCsv(today), "Sample salon bookings")}>Try it with sample data</button>
          </div>
          <input ref={inputRef} className="lrs-file" type="file" accept=".csv,.tsv,.txt,text/csv" aria-label="Choose a bookings or customer CSV file"
            onChange={(event) => { readFile(event.target.files?.[0]); event.target.value = ""; }} />
          <small>Works with appointment or customer exports from Square, Calendly, Fresha, Vagaro, Booksy, GlossGenius, Jane or a spreadsheet. It needs a client name, email or phone, and a visit date (or a last visit date). Prices make the dollar figures exact.</small>
        </div>
        {error && <p className="lrs-error" role="alert">{error}</p>}
      </section>

      {file && columns && <section className="lp-section lrs-card" aria-labelledby="lrs-columns">
        <h2 id="lrs-columns">2. Check the columns</h2>
        <p className="lrs-muted">
          {file.name}: {file.rows.length.toLocaleString("en-CA")} rows{file.truncated ? " (only the first 20,000 were read)" : ""}.
          {mode === "customers" ? " Read as a customer list: one row per client." : mode === "bookings" ? " Read as bookings: one row per visit." : ""}
        </p>
        <div className="lrs-fields lrs-columns">
          <label>This file has
            <select value={mode || "bookings"} onChange={(event) => setColumns({ ...columns, mode: event.target.value })}>
              <option value="bookings">One row per visit (bookings)</option>
              <option value="customers">One row per client (customer list)</option>
            </select>
          </label>
          {showDateOrder && <label>Dates like 03/05 mean
            <select value={columns.dateOrder || detectDateOrder(dateValues)} onChange={(event) => setColumns({ ...columns, dateOrder: event.target.value })}>
              <option value="mdy">Month first (March 5)</option>
              <option value="dmy">Day first (3 May)</option>
            </select>
          </label>}
          {columnKeys.map((key) => <label key={key}>{COLUMN_LABELS[key]}
            <select value={columns[key] || ""} onChange={(event) => setColumns({ ...columns, [key]: event.target.value })}>
              <option value="">Not in this file</option>
              {file.headers.map((header) => <option key={header} value={header}>{header}</option>)}
            </select>
          </label>)}
        </div>
        {problem && <p className="lrs-error" role="alert">{problem}</p>}
      </section>}

      {result && <section className="lp-section lrs-results" aria-labelledby="lrs-results" aria-live="polite">
        <h2 id="lrs-results">3. Your scan</h2>
        <div className="lrs-stats">
          <article className="lrs-stat is-gold">
            <span>Revenue at risk each year</span>
            <b>{money(result.yearlyAtRisk)}</b>
            <small>if these regulars don’t come back</small>
          </article>
          <article className="lrs-stat">
            <span>Regulars who stopped returning</span>
            <b>{result.lapsedRegulars.length}</b>
            <small>of {result.totalClients.toLocaleString("en-CA")} clients in this file</small>
          </article>
          <article className="lrs-stat">
            <span>Already missed since they lapsed</span>
            <b>{money(result.missedSoFar)}</b>
            <small>visits they would normally have booked</small>
          </article>
        </div>
        <ul className="lrs-facts">
          <li><FaCheck aria-hidden="true" /> {result.active} clients are on rhythm and {result.booked} already have a visit booked.</li>
          {result.oneTimers > 0 && <li><FaCheck aria-hidden="true" /> {result.oneTimers} first-time clients never booked a second visit (not counted above).</li>}
          {result.longGone > 0 && <li><FaCheck aria-hidden="true" /> {result.longGone} clients haven’t visited in over 2 years (not counted above).</li>}
          <li><FaCheck aria-hidden="true" /> Prices: {result.ticketSource === "file" ? `from your file (typical visit ${money(result.typicalTicket)})` : `your average of ${money(result.typicalTicket)} per visit`}.</li>
          {result.skippedRows > 0 && <li><FaCheck aria-hidden="true" /> {result.skippedRows} rows had no readable client or date and were skipped.</li>}
        </ul>

        {result.lapsedRegulars.length > 0 ? <>
          <div className="lrs-table-head">
            <h3>Who to win back first</h3>
            <button type="button" className="lp-secondary-button" onClick={download}><FaDownload aria-hidden="true" /> Download win-back list (CSV)</button>
          </div>
          <div className="lrs-table-wrap">
            <table className="lrs-table">
              <thead><tr><th scope="col">Client</th><th scope="col">Last visit</th><th scope="col">Usually every</th><th scope="col">Overdue by</th><th scope="col">Worth per year</th></tr></thead>
              <tbody>
                {result.lapsedRegulars.slice(0, SHOWN).map((client, index) => <tr key={`${client.name}-${index}`}>
                  <td><b>{client.name}</b><small>{client.visits} visits</small></td>
                  <td>{longDate(client.lastVisit)}</td>
                  <td>{client.intervalDays} days{client.rhythmFromOwnVisits ? "" : "*"}</td>
                  <td>{client.overdueDays} days</td>
                  <td>{money(client.yearlyValue)}</td>
                </tr>)}
              </tbody>
            </table>
          </div>
          {result.lapsedRegulars.length > SHOWN && <p className="lrs-muted">Showing the top {SHOWN} of {result.lapsedRegulars.length}. The download has everyone.</p>}
          {result.lapsedRegulars.some((client) => !client.rhythmFromOwnVisits) && <p className="lrs-muted">* Not enough of this client’s own visits to measure, so this uses the typical rhythm in your file or for your type of business.</p>}
        </> : <p className="lrs-good">No regulars have slipped past their usual rhythm. Nice work.</p>}

        <details className="lrs-method">
          <summary>How we calculate this</summary>
          <p>Each client’s usual rhythm is the median time between their completed visits. Cancelled and no-show visits are ignored. Clients with too few visits use the typical rhythm across your file, or a default for your type of business (4 weeks for barbers, 6 weeks for salons, 60 days otherwise).</p>
          <p>A regular (2 or more visits) counts as lapsed when they’re past their rhythm by at least half of it (and at least 14 days), with nothing booked. Their yearly value is their average visit price times the visits they’d make in a year at that rhythm. “Already missed” counts the visits they’d normally have made since their last one, up to a year.</p>
        </details>
      </section>}

      <section className="lp-section lrs-cta">
        <div>
          {result?.yearlyAtRisk > 0 && <p className="lrs-cta-kicker">Your scan: {money(result.yearlyAtRisk)} a year is walking out the door.</p>}
          <h2>Bring them back before they’re gone for good.</h2>
          <p>Import your win-back list into RetainAI as contacts. Follow up from one place with AI-drafted messages you review before anything sends, record visits, and RetainAI shows you the next regular who is due, before they slip.</p>
        </div>
        <div className="lrs-cta-actions">
          <a className="lp-primary-button" href={signupHrefFromScan(result)} onClick={() => rememberScanForSignup(result)}>Start your 14-day trial <FaArrowRight /></a>
          <a className="lp-secondary-button" href={BOOKING_URL}>Book a 10-minute walkthrough</a>
          <small>C$20 CAD a month after the trial. Card required; cancel before the trial ends to avoid the charge.</small>
        </div>
      </section>
    </main>
    <MarketingFooter />
  </div>;
}
