import React, { useRef, useState } from "react";
import { Dialog, DialogBackdrop, DialogPanel, DialogTitle } from "@headlessui/react";
import { LuX } from "react-icons/lu";
import { fold } from "./clientText";
import "./product-system.css";
import "./Invoices.css";

const MATCHES_SHOWN = 6;

const contactable = (leads) => (Array.isArray(leads) ? leads : []).filter((lead) => lead && (lead.name || lead.email));

/**
 * The client's name: any name can be typed, and the workspace's own clients
 * are offered while typing. Choosing one fills in their email too. Without
 * clients to offer it is an ordinary text field.
 */
function ClientName({ leads, value, onType, onChoose }) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const list = useRef(null);
  const query = fold(value.trim());
  const starts = (lead) => (` ${fold(lead.name || lead.email)}`.includes(` ${query}`) ? 0 : 1);
  const shown = (query
    ? leads.filter((lead) => fold(`${lead.name || ""} ${lead.email || ""}`).includes(query)).sort((a, b) => starts(a) - starts(b))
    : leads).slice(0, MATCHES_SHOWN);
  const listed = open && shown.length > 0;

  const choose = (lead) => {
    onChoose(lead);
    setOpen(false);
    setActive(-1);
  };
  const move = (step) => {
    if (!shown.length) return;
    const next = listed ? (active + step + shown.length) % shown.length : 0;
    setOpen(true);
    setActive(next);
    requestAnimationFrame(() => list.current?.children[next]?.scrollIntoView?.({ block: "nearest" }));
  };

  const field = {
    id: "customer_name",
    className: "product-input",
    type: "text",
    required: true,
    maxLength: 160,
    autoComplete: "off",
    "data-autofocus": "",
    value,
    onChange: (event) => {
      setActive(-1);
      setOpen(true);
      onType(event.target.value);
    },
  };
  if (!leads.length) return <input {...field} />;

  return (
    <div className="inv-picker">
      <input
        {...field}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={listed}
        aria-controls="invoice-clients"
        aria-activedescendant={listed && shown[active] ? `invoice-client-${active}` : undefined}
        onClick={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            move(event.key === "ArrowDown" ? 1 : -1);
          } else if (event.key === "Enter" && listed && shown[active]) {
            event.preventDefault();
            choose(shown[active]);
          } else if (event.key === "Escape" && listed) {
            // Closes the list, not the dialog behind it.
            event.preventDefault();
            setOpen(false);
          }
        }}
      />
      {/* Pressing a name must not take the focus out of the field first. */}
      <div className="inv-options" hidden={!listed} onMouseDown={(event) => event.preventDefault()}>
        <ul id="invoice-clients" ref={list} role="listbox" aria-label="Your clients">
          {shown.map((lead, index) => (
            <li
              key={lead.id || lead.email || lead.name}
              id={`invoice-client-${index}`}
              role="option"
              aria-selected={index === active}
              className={index === active ? "is-active" : undefined}
              onClick={() => choose(lead)}
            >
              <span>{lead.name || lead.email}</span>
              {lead.name ? <small>{lead.email || "No email address"}</small> : null}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/**
 * Write and send one invoice. What was typed is kept when the dialog closes,
 * so closing it by accident loses nothing.
 */
export default function InvoiceDialog({ open, onClose, leads, form, setForm, onSubmit, sending, error, currencies, accountCurrency, money }) {
  const set = (name) => (event) => setForm((current) => ({ ...current, [name]: event.target.value }));
  const quantity = parseInt(form.quantity || 1, 10);
  const total = parseFloat(form.price || 0) * quantity;
  const code = (form.currency || "usd").toUpperCase();

  return (
    <Dialog open={open} className="ui-dialog" onClose={onClose}>
      <DialogBackdrop transition className="ui-dialog-scrim" />
      <div className="ui-dialog-layout">
        <DialogPanel transition className="ui-dialog-panel inv-panel">
          <form className="inv-form" onSubmit={onSubmit}>
            <div className="ui-dialog-head">
              <DialogTitle as="h2">New invoice</DialogTitle>
              <button type="button" className="ui-close" aria-label="Close" onClick={onClose}><LuX aria-hidden="true" /></button>
            </div>

            <div className="inv-fields">
              <div className="ui-field">
                <label htmlFor="customer_name">Client name</label>
                <ClientName
                  leads={contactable(leads)}
                  value={form.customer_name}
                  onType={(name) => setForm((current) => ({ ...current, customer_name: name }))}
                  onChoose={(lead) => setForm((current) => ({ ...current, customer_name: lead.name || lead.email || "", customer_email: lead.email || "" }))}
                />
              </div>
              <div className="ui-field">
                <label htmlFor="customer_email">Client email</label>
                <input id="customer_email" className="product-input" type="email" required autoComplete="off" value={form.customer_email} onChange={set("customer_email")} />
              </div>
              <div className="ui-field">
                <label htmlFor="item_name">Item or service</label>
                <input id="item_name" className="product-input" type="text" required maxLength={1000} autoComplete="off" value={form.item_name} onChange={set("item_name")} />
              </div>
              <div className="inv-numbers">
                <div className="ui-field">
                  <label htmlFor="invoice-Price">Price</label>
                  <input id="invoice-Price" className="product-input ui-num" type="number" inputMode="decimal" required step="0.01" min="0" value={form.price} onChange={set("price")} />
                </div>
                <div className="ui-field">
                  <label htmlFor="invoice-Quantity">Quantity</label>
                  <input id="invoice-Quantity" className="product-input ui-num" type="number" inputMode="numeric" required min="1" max="1000" value={form.quantity} onChange={set("quantity")} />
                </div>
                <div className="ui-field">
                  <label htmlFor="invoice-Currency">Currency</label>
                  <select id="invoice-Currency" className="product-input" value={form.currency} onChange={(event) => setForm((current) => ({ ...current, currency: event.target.value.toLowerCase() }))}>
                    {currencies.map((currency) => <option key={currency} value={currency}>{currency.toUpperCase()}</option>)}
                  </select>
                </div>
              </div>
              {accountCurrency && code !== accountCurrency ? (
                <p className="ui-hint inv-currency">Your Stripe account uses {accountCurrency}. Billing one client in two currencies can cause errors.</p>
              ) : null}
            </div>

            <div className="inv-foot">
              {error ? <p role="alert" className="inv-error">{error}</p> : null}
              <p className="inv-total"><span>Total in {code}</span> <strong>{money(Number.isFinite(total) && total > 0 ? total : 0, form.currency, false)}</strong></p>
              <p className="ui-hint">Stripe emails it to your client with a link to pay. It is due in 7 days.</p>
              <div className="ui-actions">
                <button type="submit" className="product-button primary inv-send" aria-disabled={sending}>{sending ? "Sending" : "Send invoice"}</button>
                <button type="button" className="product-button" onClick={onClose}>Cancel</button>
              </div>
            </div>
          </form>
        </DialogPanel>
      </div>
    </Dialog>
  );
}
