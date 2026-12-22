import React, { useEffect, useMemo, useRef, useState } from "react";
import { LuDownload, LuLock, LuPlus } from "react-icons/lu";
import { BOOKING_URL, MarketingFooter, MarketingNav } from "../components/LandingPage";
import {
  COLUMN_LABELS, DEFAULT_TICKET, MAX_FILE_BYTES, ScanError, detectColumns, detectDateOrder, detectMode, hasNumericDates, localToday, parseCsv,
  clientTotal, runScan, sampleBookingsCsv, sampleScan, scanCount, scanFacts, skippedRowsFact, winBackCsv,
} from "../lostRevenueScan";
import { prefersCalm } from "../motion";
import { cad, rememberScanForSignup, signupHrefFromScan } from "../scanHandoff";
import ScanLines from "./ScanLines";
import "./PublicPage.css";
import "./LostRevenueScan.css";

const BUSINESS_TYPES = [
  ["Hair salon", "Hair salon"],
  ["Barbershop", "Barbershop"],
  ["Spa, nails, lashes or esthetics", "Spa, nails, lashes or esthetics"],
  ["Other service business", "Other service business (massage, physio, training, grooming…)"],
];
const SHOWN = 25;
const EXAMPLES = 3;

export default function LostRevenueScan() {
  const [file, setFile] = useState(null);
  const [columns, setColumns] = useState(null);
  const [error, setError] = useState("");
  const [businessType, setBusinessType] = useState(BUSINESS_TYPES[0][0]);
  const [ticket, setTicket] = useState(String(DEFAULT_TICKET));
  const [dragging, setDragging] = useState(false);
  const [checking, setChecking] = useState(false);
  const [drawing, setDrawing] = useState(false);
  const [reading, setReading] = useState("");
  const inputRef = useRef(null);
  const chooseRef = useRef(null);
  const errorRef = useRef(null);
  const answer = useRef(null);
  const fileRequest = useRef(0);
  const today = useMemo(() => localToday(), []);
  const example = useMemo(() => sampleScan(today), [today]);

  const load = (text, name, sample = false) => {
    setReading("");
    setError("");
    try {
      const parsed = parseCsv(text);
      if (!parsed.rows.length) throw new ScanError("The file has column names but no rows.");
      setFile({ ...parsed, name, sample, id: fileRequest.current });
      setColumns(detectColumns(parsed.headers));
      setChecking(false);
      setDrawing(!prefersCalm());
    } catch (exc) {
      setFile(null);
      setColumns(null);
      setError(exc instanceof ScanError ? exc.message : "This file could not be read. Save it as CSV and try again.");
    }
  };

  const readFile = (picked) => {
    if (!picked) return;
    const request = ++fileRequest.current;
    setFile(null);
    setColumns(null);
    setReading("");
    setError("");
    if (picked.size > MAX_FILE_BYTES) { setError("That file is over 5 MB. Export a shorter date range (the last 2 years is plenty)."); return; }
    if (!/\.(csv|tsv|txt)$/i.test(picked.name)) { setError("Choose a CSV file. In Excel or Numbers, save or export the sheet as CSV first."); return; }
    const reader = new FileReader();
    reader.onload = () => {
      if (request === fileRequest.current) load(String(reader.result || ""), picked.name);
    };
    reader.onerror = () => {
      if (request !== fileRequest.current) return;
      setReading("");
      setError("This file could not be read. Try exporting it again.");
    };
    setReading(picked.name);
    reader.readAsText(picked);
  };

  const trySample = () => {
    fileRequest.current += 1;
    load(sampleBookingsCsv(today), "Sample salon bookings", true);
  };
  // The whole page takes a dropped file: one that misses the box would otherwise
  // replace the page with its contents.
  const hasFile = (event) => Boolean(event.dataTransfer && Array.from(event.dataTransfer.types || []).includes("Files"));
  const dropTarget = {
    onDragOver: (event) => { if (!hasFile(event)) return; event.preventDefault(); setDragging(true); },
    onDragLeave: (event) => { if (!event.currentTarget.contains(event.relatedTarget)) setDragging(false); },
    onDrop: (event) => { if (!hasFile(event)) return; event.preventDefault(); setDragging(false); readFile(event.dataTransfer.files?.[0]); },
  };
  // A file has been read: go to what it says, or to the column that needs a
  // hand. Only a new file moves the page; changing a column updates in place.
  useEffect(() => {
    if (!file || !answer.current) return;
    answer.current.focus({ preventScroll: true });
    answer.current.scrollIntoView?.({ block: "start", behavior: prefersCalm() ? "instant" : "smooth" });
  }, [file]);
  // A file that could not be read: back to the button, with the reason in view.
  useEffect(() => {
    if (!error) return;
    chooseRef.current?.focus({ preventScroll: true });
    errorRef.current?.scrollIntoView?.({ block: "nearest", behavior: prefersCalm() ? "instant" : "smooth" });
  }, [error]);
  useEffect(() => {
    if (!drawing) return undefined;
    const timer = setTimeout(() => setDrawing(false), 1600);
    return () => clearTimeout(timer);
  }, [drawing, file]);

  const scan = useMemo(() => {
    if (!file || !columns) return { result: null, problem: "" };
    try {
      return { result: runScan({ rows: file.rows, columns, today, businessType, averageTicket: Number(ticket) }), problem: "" };
    } catch (exc) {
      return { result: null, problem: exc instanceof ScanError ? exc.message : "Something in this file couldn't be scanned. Check the columns below." };
    }
  }, [file, columns, today, businessType, ticket]);
  const { result, problem } = scan;
  useEffect(() => { if (problem) setChecking(true); }, [problem]);
  const lapsedCount = result ? result.lapsedRegulars.length : 0;
  const oneLapsedRegular = lapsedCount === 1;
  const noneLapsed = Boolean(result) && lapsedCount === 0; // nobody to win back, so the page can't offer a list
  const trialHref = file?.sample ? "/signup?from=sample" : signupHrefFromScan(result);
  const rememberScan = () => rememberScanForSignup(file?.sample ? null : result);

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

  // The first fact belongs with the list: for a customer list it says what to
  // check before contacting anyone on it.
  const [onRhythm, ...facts] = result ? scanFacts(result) : [];
  if (result?.skippedRows > 0) facts.push(skippedRowsFact(result.skippedRows));

  return <div className="lp-page pg lrs-page" {...dropTarget}>
    <a className="lp-skip" href="#main-content">Skip to content</a>
    <MarketingNav trialHref={trialHref} onTrialClick={rememberScan} secondaryTrial />
    <main id="main-content" className="pg-main">
      <div className="lrs-start">
        <header className="lrs-say">
          <h1 className="pg-title">Find the regulars who quietly stopped coming back</h1>
          <p className="pg-lead">Drop in a bookings or customer export. In seconds you’ll see who is past their usual rhythm, what they were worth to you each year, and a <span className="lrs-together">win-back</span> list you can download.</p>
          <div className="pg-actions">
            <a className="product-button primary lrs-jump" href="#lrs-setup">Use my bookings</a>
            <button type="button" className="product-button" onClick={trySample}>See a sample scan</button>
          </div>
          <p className="pg-quiet">Free, and no signup.</p>
        </header>

        <section className="lrs-setup" aria-labelledby="lrs-setup">
          <h2 id="lrs-setup" tabIndex={-1}>Tell us a little, then add your file</h2>
          <div className="lrs-fields">
            <div>
              <label htmlFor="lrs-type">Type of business</label>
              <select id="lrs-type" className="product-input" value={businessType} aria-describedby="lrs-type-hint" onChange={(event) => setBusinessType(event.target.value)}>
                {BUSINESS_TYPES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
              <p className="pg-small" id="lrs-type-hint">For clients with little history</p>
            </div>
            <div>
              <label htmlFor="lrs-price">Average visit price (C$)</label>
              <input id="lrs-price" className="product-input" type="number" min="1" max="5000" inputMode="decimal" value={ticket} aria-describedby="lrs-price-hint" onChange={(event) => setTicket(event.target.value)} />
              <p className="pg-small" id="lrs-price-hint">If your file has no prices</p>
            </div>
          </div>
          <div className={`lrs-drop${dragging ? " is-dragging" : ""}`}>
            <p>
              <b>{reading ? `Reading ${reading}…` : "Add a bookings or customer export"}</b>
              <span className="pg-small lrs-drop-hint">Drop it anywhere on this page</span>
            </p>
            <span className="ui-sr" role="status">{reading ? `Reading ${reading}` : ""}</span>
            <button type="button" className="product-button primary" ref={chooseRef} onClick={() => inputRef.current?.click()}>Choose a CSV file</button>
            <input ref={inputRef} className="lrs-file" type="file" tabIndex={-1} accept=".csv,.tsv,.txt,text/csv" aria-label="Choose a bookings or customer CSV file"
              onChange={(event) => { readFile(event.target.files?.[0]); event.target.value = ""; }} />
          </div>
          {error && <p className="lrs-error" role="alert" ref={errorRef}>{error}</p>}
          <p className="lrs-privacy"><LuLock aria-hidden="true" /> <span>Your file never leaves this browser. Customer records stay on your device.</span></p>
          <p className="pg-small">Works with appointment or customer exports from Square, Calendly, Fresha, Vagaro, Booksy, GlossGenius, Jane or a spreadsheet. Include a client name, email or phone. Bookings need a visit date. Customer lists need a last visit date and a visit count. Prices help estimate the value of each visit.</p>
        </section>

        {!file && <figure className="lrs-example" aria-labelledby="lrs-example">
          <figcaption id="lrs-example"><b>Example result from a sample salon</b><span><b>{cad(example.yearlyAtRisk)}</b> in revenue at risk each year from {example.lapsedRegulars.length} regulars. Here are {EXAMPLES}.</span></figcaption>
          <ScanLines clients={example.lapsedRegulars.slice(0, EXAMPLES)} today={today} labelledBy="lrs-example" dates />
          <p className="pg-quiet">Each dot is a completed visit. The ring is when the next one was expected, and the marigold bar is how long ago that was.</p>
        </figure>}
      </div>

      {file && columns && <section className="pg-section lrs-results" aria-labelledby="lrs-results">
        <h2 id="lrs-results" className="pg-heading" ref={answer} tabIndex={-1}>{!result ? "Check the columns" : file.sample ? "Sample salon results" : "Your scan"}</h2>
        {file.sample && <p className="lrs-note">These figures come from fictional bookings. <a className="pg-link" href="#lrs-setup">Scan your own file</a></p>}
        {problem && <p className="lrs-error" role="alert">{problem}</p>}
        {result?.missingVisitCounts > 0 && <p className="lrs-note">
          {scanCount(result.missingVisitCounts, "row")} {result.missingVisitCounts === 1 ? "was" : "were"} left out because the visit count was missing or invalid. These totals cover {clientTotal(result.totalClients)} with a usable count.
        </p>}

        {result && <div aria-live="polite" aria-atomic="true">
          {lapsedCount > 0 ? <div className="lrs-figures">
            <article>
              <div>
                <h3>Revenue at risk each year</h3>
                <b>{cad(result.yearlyAtRisk)}</b>
              </div>
              <p>{oneLapsedRegular ? "if this regular doesn’t come back" : "if these regulars don’t come back"}</p>
            </article>
            <article>
              <div>
                <h3>{oneLapsedRegular ? "Regular who stopped returning" : "Regulars who stopped returning"}</h3>
                <b>{lapsedCount}</b>
              </div>
              <p>of {clientTotal(result.totalClients)} {result.missingVisitCounts > 0 ? "with a usable visit count" : "in this file"}</p>
            </article>
            <article>
              <div>
                <h3>Already missed since they lapsed</h3>
                <b>{cad(result.missedSoFar)}</b>
              </div>
              <p>visits they would normally have booked</p>
            </article>
          </div> : <p className="lrs-good">{result.missingVisitCounts > 0
            ? "No lapsed regulars were found among clients with a usable visit count."
            : "No regulars have slipped past their usual rhythm. Nice work."}</p>}
        </div>}
        {noneLapsed && <p className="pg-quiet">{onRhythm}</p>}
        {lapsedCount > 0 && <p className="pg-quiet lrs-prices">These are estimates. Prices: {result.ticketSource === "file" ? `from your file (typical visit ${cad(result.typicalTicket)})` : `your average of ${cad(result.typicalTicket)} per visit`}.</p>}

        <details className="pg-fold lrs-columns" open={checking || Boolean(problem)} onToggle={(event) => setChecking(event.currentTarget.open)}>
          <summary>
            <span>
              {file.name}: {scanCount(file.rows.length, "row")}{file.truncated ? " (only the first 20,000 were read)" : ""}.
              {mode === "customers" ? " Read as a customer list: one row per client." : mode === "bookings" ? " Read as bookings: one row per visit." : ""}
            </span>
            <span className="lrs-columns-open">{result ? "Check the columns" : ""} <LuPlus aria-hidden="true" /></span>
          </summary>
          <div className="lrs-fields">
            <label>This file has
              <select className="product-input" value={mode || "bookings"} onChange={(event) => setColumns({ ...columns, mode: event.target.value })}>
                <option value="bookings">One row per visit (bookings)</option>
                <option value="customers">One row per client (customer list)</option>
              </select>
            </label>
            {showDateOrder && <label>Dates like 03/05 mean
              <select className="product-input" value={columns.dateOrder || detectDateOrder(dateValues)} onChange={(event) => setColumns({ ...columns, dateOrder: event.target.value })}>
                <option value="mdy">Month first (March 5)</option>
                <option value="dmy">Day first (3 May)</option>
              </select>
            </label>}
            {columnKeys.map((key) => <label key={key}>{COLUMN_LABELS[key]}
              <select className="product-input" value={columns[key] || ""} onChange={(event) => setColumns({ ...columns, [key]: event.target.value })}>
                <option value="">Not in this file</option>
                {file.headers.map((header) => <option key={header} value={header}>{header}</option>)}
              </select>
            </label>)}
          </div>
        </details>
        {!result && <button type="button" className="product-button lrs-another" onClick={() => inputRef.current?.click()}>Choose another file</button>}

        {lapsedCount > 0 && <>
          <div className="lrs-who">
            <div>
              <h3 id="lrs-who">Who to win back first</h3>
              <p className="pg-quiet">Highest yearly value first. {onRhythm}</p>
            </div>
            <button type="button" className="product-button primary" onClick={download}><LuDownload aria-hidden="true" /> Download win-back list (CSV)</button>
          </div>
          <ScanLines key={file.id} clients={result.lapsedRegulars.slice(0, SHOWN)} today={today} labelledBy="lrs-who" drawing={drawing} />
          {lapsedCount > SHOWN && <p className="pg-quiet">Showing the top {SHOWN} of {lapsedCount}. The download has everyone.</p>}
          {result.lapsedRegulars.slice(0, SHOWN).some((client) => !client.rhythmFromOwnVisits) && <p className="pg-quiet">* Not enough of this client’s own visits to measure, so this uses the typical rhythm in your file or for your type of business.</p>}
        </>}
        {facts.length > 0 && <ul className="lrs-facts">{facts.map((fact) => <li key={fact}>{fact}</li>)}</ul>}

        {result && <details className="pg-fold lrs-method">
          <summary>How we calculate this <LuPlus aria-hidden="true" /></summary>
          <p>{mode === "customers"
            ? "For a customer list, the scan estimates each client’s usual rhythm from their first visit, last visit and visit count. If the file includes total spend, the scan divides that by the visit count to estimate their average visit price."
            : "Each client’s usual rhythm is the median time between their completed visits. Cancelled and no-show visits are ignored."} When there’s too little history, the scan uses the typical rhythm across your file or a default for your type of business (4 weeks for barbers, 6 weeks for salons, 60 days otherwise).</p>
          <p>A regular (2 or more visits) counts as lapsed when they’re past their rhythm by at least half of it (and at least 14 days){mode === "bookings" && ", with nothing booked"}. Their yearly value is their average visit price times the visits they’d make in a year at that rhythm. “Already missed” counts the visits they’d normally have made since their last one, up to a year.</p>
        </details>}
      </section>}

      <section className="pg-section pg-band lrs-cta" aria-labelledby="lrs-next">
        <div>
          {result?.yearlyAtRisk > 0 && !file.sample && <p className="lrs-kicker">Estimated annual value of your lapsed regulars: {cad(result.yearlyAtRisk)}.</p>}
          <h2 className="pg-heading" id="lrs-next">{noneLapsed ? "Keep it that way" : "Bring them back before they’re gone for good"}</h2>
          <p className="pg-lead">Import your {noneLapsed ? "clients" : "win-back list"} into RetainAI as contacts. Follow up from one place with AI-drafted messages you review before anything sends, record visits, and RetainAI shows you the next regular who is due, before they slip.</p>
        </div>
        <div>
          <div className="pg-actions">
            <a className="product-button primary" href={trialHref} onClick={rememberScan}>Start your 14-day trial</a>
            <a className="product-button" href={BOOKING_URL}>Book a 10-minute walkthrough</a>
          </div>
          <p className="pg-small">C$20 CAD a month after the trial. Card required; cancel before the trial ends to avoid the charge.</p>
        </div>
      </section>
    </main>
    <MarketingFooter />
  </div>;
}
