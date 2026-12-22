import React, { useState } from "react";
import { Dialog, DialogBackdrop, DialogPanel, DialogTitle } from "@headlessui/react";
import { LuX } from "react-icons/lu";
import { fold, sameContact } from "./clientText";
import "./product-system.css";

// Something in the form that the client who is already here does not have.
const hasMore = (typed, client) => Boolean(
  !fold(client.name).includes(fold(typed.name).trim())
  || typed.updates?.length
  || (typed.birthday && typed.birthday !== String(client.birthday || "").slice(0, 10))
  || typed.tags?.some((tag) => !client.tags?.includes(tag))
  || (typed.email?.trim() && !sameContact([client], { email: typed.email }))
  || (typed.phone?.trim() && !sameContact([client], { phone: typed.phone }))
);

/**
 * Asked over the Add client form when someone already has that email address or
 * phone number. `match` is { client, has, typed }, or null while it is closed.
 * Closing it goes back to the form as it was.
 */
export default function SameClientDialog({ match, onOpenClient, onAdd, onClose }) {
  // The words stay while it leaves.
  const [shown, setShown] = useState(match);
  if (match && match !== shown) setShown(match);
  const { client, has, typed } = shown || {};
  const name = client?.name || "Another client";
  // Neither answers again while it leaves: Enter may be pressed twice.
  const add = () => { if (match) onAdd(typed); };
  const open = () => {
    if (!match) return;
    if (hasMore(typed, client) && !window.confirm(`Open ${client.name || "this client"} without saving what you wrote?`)) return;
    onOpenClient(client);
  };
  return (
    <Dialog open={Boolean(match)} onClose={onClose} className="ui-dialog">
      <DialogBackdrop transition className="ui-dialog-scrim" />
      <div className="ui-dialog-layout">
        <DialogPanel transition className="ui-dialog-panel">
          <div className="ui-dialog-head">
            <DialogTitle as="h2">Add a second client?</DialogTitle>
            <button type="button" className="ui-close" onClick={onClose} aria-label="Close"><LuX aria-hidden="true" /></button>
          </div>
          <p>{name} already has this {has}.</p>
          <div className="ui-actions">
            <button type="button" className="product-button primary" data-autofocus onClick={open}>Open client</button>
            <button type="button" className="product-button" onClick={add}>Add anyway</button>
          </div>
        </DialogPanel>
      </div>
    </Dialog>
  );
}
