import { useLayoutEffect, useRef } from "react";
import useBackToClose from "./useBackToClose";

/**
 * What every dialog does when it is asked to leave: <Dialog {...useDialog(open, onClose)}>.
 * Back calls `onClose` like Escape does, and a dialog that stays keeps the
 * keyboard: on Escape, Headless UI blurs the control in use before it asks.
 * While `saving`, Escape does nothing.
 */
export default function useDialog(open, onClose, saving = false) {
  const stays = useRef(open);
  useLayoutEffect(() => { stays.current = open; }, [open]);
  useBackToClose(open, onClose);
  return {
    open,
    onClose,
    onKeyDown: (event) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (saving) {
        event.preventDefault();
        return;
      }
      const held = document.activeElement;
      if (!event.currentTarget.contains(held)) return; // in a dialog on top of this one
      setTimeout(() => {
        if (stays.current && document.activeElement === document.body) held?.focus({ preventScroll: true });
      });
    },
  };
}
