import React from "react";
import { Dialog, DialogBackdrop, DialogPanel } from "@headlessui/react";
import useDialog from "./useDialog";
import "./product-system.css";

/**
 * The frame of every dialog: a panel in the middle of the page, a sheet from
 * the bottom edge on a phone. Escape, a press outside and Back all call
 * `onClose`. Keep it mounted and tell it `open`, so it can leave the way it came.
 */
export default function AppDialog({ open, onClose, saving, className = "", children }) {
  return (
    <Dialog {...useDialog(open, onClose, saving)} className="ui-dialog">
      <DialogBackdrop transition className="ui-dialog-scrim" />
      <div className="ui-dialog-layout">
        <DialogPanel transition className={`ui-dialog-panel ${className}`}>{children}</DialogPanel>
      </div>
    </Dialog>
  );
}
