import React, { useCallback, useEffect, useState } from "react";
import { LuDownload, LuPlus } from "react-icons/lu";
import "./PartnerLedger.css";

const money = (amount, currency) => new Intl.NumberFormat("en-CA", {style: "currency", currency: currency.toUpperCase(), currencyDisplay: "code"}).format(amount / 100);
const date = value => value ? new Date(value * 1000).toLocaleString() : "Not yet";

// Each row is [key, ...cells]. The table scrolls inside its own frame on a phone.
function Table({ title, columns, rows, empty }) {
  return <>
    <h3>{title}</h3>
    {rows.length > 0 ? <div className="owner-table-wrap" role="region" aria-label={title} tabIndex={0}>
      <table className="owner-table">
        <thead><tr>{columns.map(column => <th key={column} scope="col">{column}</th>)}</tr></thead>
        <tbody>{rows.map(([key, ...cells]) => <tr key={key}>{cells.map((cell, index) => <td key={columns[index]}>{cell}</td>)}</tr>)}</tbody>
      </table>
    </div> : <p>{empty}</p>}
  </>;
}

export default function PartnerLedger({ endpoint, linkBase }) {
  const [data, setData] = useState(null), [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(""), [problem, setProblem] = useState("");
  const [references, setReferences] = useState({});
  const request = useCallback(async (body) => {
    const response = await fetch(endpoint, {credentials: "include", cache: "no-store", ...(body ? {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(body)} : {})});
    const result = await response.json();
    if (!response.ok) throw new Error(result.message || result.error || "The ledger could not be loaded.");
    return {...result, checkedAt: Date.now() / 1000};
  }, [endpoint]);
  useEffect(() => { request().then(setData).catch(e => setProblem(e.message)); }, [request]);
  // The buttons keep the keyboard while they work, so a second press is stopped here.
  async function act(body) {
    if (busy) return false;
    setBusy(true); setMessage(""); setProblem("");
    try { setData(await request(body)); setMessage(body?.op === "record" ? "External payment recorded. No money was transferred by this app." : "Ledger updated."); return true; }
    catch (error) { setProblem(error.message); return false; }
    finally { setBusy(false); }
  }
  async function refresh() {
    if (busy) return;
    setBusy(true); setProblem(""); setMessage("Checking Stripe payments and refunds…");
    try {
      const latest = await request();
      for (const referral of latest.referrals) await request({op: "sync", customerId: referral.customerId});
      setData(await request()); setMessage("Stripe reconciliation complete.");
    } catch (error) { setMessage(""); setProblem(error.message); await request().then(setData).catch(() => {}); }
    finally { setBusy(false); }
  }
  async function create(event) {
    event.preventDefault();
    const form = event.currentTarget, values = new FormData(form);
    if (await act({op: "create", code: values.get("code"), name: values.get("name"), email: values.get("email"), accepted: values.get("accepted") === "on"})) form.reset();
  }
  function exportLedger() {
    const url = URL.createObjectURL(new Blob([JSON.stringify({...data, exportedAt: new Date().toISOString()}, null, 2)], {type: "application/json"}));
    const a = document.createElement("a"); a.href = url; a.download = `partner-ledger-${new Date().toISOString().slice(0, 10)}.json`; a.click(); URL.revokeObjectURL(url);
  }
  // Paying is held back until this partner's customers are freshly checked and nothing is under review.
  const isBlocked = (code) => data.referrals.some(r => r.code === code && (r.error || data.checkedAt - r.syncedAt > 300)) || data.invoices.some(i => i.code === code && i.status === "review");

  return <section className="product-card partner-ledger" aria-labelledby="ledger-title">
    <div className="product-card-header">
      <div>
        <h2 id="ledger-title">Partners &amp; commissions</h2>
        <p className="product-card-copy">30% of paid base membership revenue for the first 12 months. Taxes and add-ons excluded. Refunds reduce the balance.</p>
        <p className="product-card-copy">New accounts use the first valid partner link within 60 days. Commissions have a 30-day hold. Refresh before paying; check review holds and self-referrals. Payments are sent separately, then recorded here.</p>
      </div>
      <button type="button" className="product-button" aria-disabled={busy || undefined} onClick={refresh}>{busy ? "Working…" : "Refresh from Stripe"}</button>
    </div>
    {problem && <p role="alert" className="ui-notice bad">{problem}</p>}
    <p role="status" className={message ? "ui-notice" : undefined}>{message}</p>
    {data && <>
      <p className="owner-account-summary">
        <strong>{data.livemode ? "Live accounting" : "Test accounting, no live balances"}</strong>
        <span><strong>{data.partners.length}</strong>{data.partners.length === 1 ? "partner" : "partners"}</span>
        <span><strong>{data.referrals.length}</strong>attributed {data.referrals.length === 1 ? "customer" : "customers"}</span>
      </p>

      <details className="ledger-add">
        <summary>Add an accepted partner <LuPlus aria-hidden="true" /></summary>
        <form onSubmit={create}>
          <label>Partner or business name<input className="product-input" name="name" required maxLength={120} /></label>
          <label>Business email<input className="product-input" name="email" type="email" required maxLength={254} /></label>
          <label>Link code<input className="product-input" name="code" required pattern="[a-z0-9][a-z0-9-]{2,39}" placeholder="example-stylist" /><small>3 to 40 lowercase letters, numbers or hyphens.</small></label>
          <label className="ledger-accepted"><input name="accepted" type="checkbox" required /><span>The partner accepted our written terms, including attribution, commission, refunds, disclosures and monthly payout timing.</span></label>
          <button className="product-button primary" aria-disabled={busy || undefined}>Create partner link</button>
        </form>
      </details>

      {data.partners.length > 0 ? <ul className="ledger-rows" aria-label="Partners">{data.partners.map(partner => <li key={partner.code}>
        <div>
          <h3>{partner.name}</h3>
          <p>{partner.email}</p>
          <p><a className="ui-link" href={`${linkBase}${partner.code}`}>{`${linkBase}${partner.code}`}</a></p>
        </div>
        <span className={`status-pill${partner.active ? " active" : ""}`}>{partner.active ? "Accepting new referrals" : "New referrals paused"}</span>
        <button type="button" className="product-button" aria-label={`${partner.active ? "Pause" : "Resume"} link for ${partner.name}`} aria-disabled={busy || undefined} onClick={() => act({op: "toggle", code: partner.code, active: !partner.active})}>{partner.active ? "Pause link" : "Resume link"}</button>
      </li>)}</ul> : <p>No partners enrolled yet. Add a partner after they accept the offer; prospects are not enrolled automatically.</p>}

      <h3>Balances after recorded payments</h3>
      <p className="product-card-copy">Negative balances carry refunded commission forward. Pending commissions are in the invoice ledger below.</p>
      {data.balances.length > 0 ? <ul className="ledger-rows">{data.balances.map(balance => {
        const key = `${balance.code}:${balance.currency}`;
        const amount = money(balance.amountMinor, balance.currency);
        const blocked = isBlocked(balance.code);
        return <li key={key}>
          <form onSubmit={event => { event.preventDefault(); act({op: "record", ...balance, reference: references[key] || ""}); }}>
            <h4>{balance.code}: {amount}</h4>
            <label>External payment reference<input className="product-input" required maxLength={120} value={references[key] || ""} onChange={e => setReferences({...references, [key]: e.target.value})} /></label>
            <button className="product-button" disabled={blocked || balance.amountMinor <= 0} aria-disabled={busy || undefined}>Record {amount} already sent</button>
            {blocked && <p>Refresh all customers and resolve review holds first.</p>}
          </form>
        </li>;
      })}</ul> : <p>No paid referral invoices yet.</p>}

      <Table title="Attributed customers" columns={["Partner", "Stripe customer", "First paid", "Last checked", "Review"]} empty="No attributed customers yet."
        rows={data.referrals.map(r => [r.customerId, r.code, r.customerId, date(r.firstPaidAt), date(r.syncedAt), r.error || "Current"])} />
      <Table title="Invoice ledger" columns={["Partner", "Invoice", "Commission", "Status", "Hold ends", "Notes"]} empty="No invoices yet."
        rows={data.invoices.map(i => [i.invoiceId, i.code, i.invoiceId, money(i.commissionMinor, i.currency), i.status === "pending" && i.holdUntil <= data.checkedAt ? "available" : i.status, date(i.holdUntil), i.reason])} />
      <Table title="Recorded external payments" columns={["Partner", "Amount", "Reference", "Recorded"]} empty="No payments recorded yet."
        rows={data.payouts.map(p => [p.reference, p.code, money(p.amountMinor, p.currency), p.reference, date(p.recordedAt)])} />
      <div className="ui-actions"><button type="button" className="product-button" onClick={exportLedger}><LuDownload aria-hidden="true" /> Download accounting snapshot</button></div>
    </>}
  </section>;
}
