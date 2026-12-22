import React from "react";
import { Dialog, DialogBackdrop, DialogPanel } from "@headlessui/react";
import useBackToClose from "./useBackToClose";
import "./product-system.css";

/**
 * The frame of every dialog: a panel in the middle of the page, a sheet from
 * the bottom edge on a phone. Escape, a press outside and Back all call
 * `onClose`. Keep it mounted and tell it `open`, so it can leave the way it came.
 */
export default function AppDialog({ open, onClose, className = "", children }) {
  useBackToClose(open, onClose);
  return (
    <Dialog open={open} onClose={onClose} className="ui-dialog">
      <DialogBackdrop transition className="ui-dialog-scrim" />
      <div className="ui-dialog-layout">
        <DialogPanel transition className={`ui-dialog-panel ${className}`}>{children}</DialogPanel>
      </div>
    </Dialog>
  );
}
