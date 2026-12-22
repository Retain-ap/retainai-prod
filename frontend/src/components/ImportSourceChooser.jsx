import React, { useId } from "react";
import { Description, Dialog, DialogBackdrop, DialogPanel, DialogTitle } from "@headlessui/react";
import { FaAndroid, FaApple, FaGoogle, FaMicrosoft, FaWhatsapp } from "react-icons/fa";
import { LuBookUser, LuFileSpreadsheet, LuFileText, LuSheet, LuX } from "react-icons/lu";
import { SOURCES } from "./contactImportSources";
import "./product-system.css";
import "./ImportSourceChooser.css";

// The brands' own marks where there is one, line icons for the rest.
const ICONS = { apple: FaApple, android: FaAndroid, google: FaGoogle, whatsapp: FaWhatsapp, outlook: FaMicrosoft, sheets: LuSheet, excel: LuFileSpreadsheet, other: LuFileText };
const GROUPS = ["Contacts & spreadsheets", "CRMs"];

export default function ImportSourceChooser({ open, onClose, onSelect }) {
  const descriptionId = useId();
  return (
    <Dialog open={open} onClose={onClose} className="ui-dialog">
      <DialogBackdrop transition className="ui-dialog-scrim" />
      <div className="ui-dialog-layout">
        <DialogPanel transition className="ui-dialog-panel import-chooser-panel">
          <div className="ui-dialog-head">
            <DialogTitle>Where are your contacts?</DialogTitle>
            <button type="button" className="ui-close" onClick={onClose} aria-label="Close import source chooser" data-autofocus><LuX aria-hidden="true" /></button>
          </div>
          <div className="import-chooser-body">
            <Description className="import-chooser-lead">Choose a service to see the right import steps. You’ll review your contacts before saving them.</Description>
            {GROUPS.map(group => (
              <section className="import-chooser-group" key={group} aria-label={group}>
                <h3>{group}</h3>
                <div className="import-chooser-list">
                  {SOURCES.filter(source => source.group === group).map(source => {
                    const Icon = ICONS[source.key] || LuBookUser;
                    return (
                      <button type="button" className="import-chooser-option" key={source.key} onClick={() => onSelect(source.key)} aria-label={source.label} aria-describedby={`${descriptionId}-${source.key}`}>
                        <Icon aria-hidden="true" />
                        <span><strong>{source.label}</strong><small id={`${descriptionId}-${source.key}`}>{source.detail}</small></span>
                      </button>
                    );
                  })}
                </div>
              </section>
            ))}
            <p className="import-chooser-note">Importing never sends a message or records marketing consent.</p>
          </div>
        </DialogPanel>
      </div>
    </Dialog>
  );
}
