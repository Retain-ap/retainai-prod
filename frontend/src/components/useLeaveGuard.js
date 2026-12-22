import { useCallback, useEffect, useRef } from "react";

const ask = (event) => {
  event.preventDefault();
  event.returnValue = true; // older browsers
};

/**
 * While `guard(true)`, the browser asks before this page is closed or reloaded.
 * Nothing is left behind once the screen that used it has gone, even if a save
 * it started fails later.
 */
export default function useLeaveGuard() {
  const here = useRef(false);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
      window.removeEventListener("beforeunload", ask);
    };
  }, []);
  return useCallback((needed) => {
    if (needed && here.current) window.addEventListener("beforeunload", ask);
    else window.removeEventListener("beforeunload", ask);
  }, []);
}
