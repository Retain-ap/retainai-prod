// File: frontend/src/components/StripeConnectCard.jsx
import React, { useEffect, useState } from "react";
import { SiStripe } from "react-icons/si";
import { apiUrl } from "../apiBase";
import { AppRow, ConfirmDialog, Facts, Fact, Said, StateButton } from "./SettingsParts";
import { fetchJson } from "./settingsRequest";

/** Where the Stripe account stands, in words, for every place that shows it. */
export function stripeState(user) {
  if (user?.stripe_connected === true) return { key: "ready", word: "Connected", tone: "good" };
  if (user?.stripe_status === "unknown") return { key: "unknown", word: "Status unknown", tone: "bad" };
  if (user?.stripe_account_id) return { key: "pending", word: "Finish setup", tone: "bad" };
  return { key: "none", word: "Not connected", tone: "" };
}

const LINES = {
  ready: "Clients can pay your invoices by card. Payouts, balances and account settings are in Stripe.",
  unknown: "We could not check your Stripe account just now.",
  pending: "Stripe still needs a few details before you can send invoices.",
  none: "Send invoices and let clients pay you by card.",
};

export default function StripeConnectCard({ user, refreshUser, message }) {
  const [busy, setBusy] = useState(""); // which button is working
  const [error, setError] = useState("");
  const [choosing, setChoosing] = useState(false);
  const [ask, setAsk] = useState(null);
  const { key, word, tone } = stripeState(user);

  const address = (path) => apiUrl(`${path}?user_email=${encodeURIComponent(user.email)}`);

  // Back from Stripe with the browser's Back button, the page can be the very
  // one that was left, still saying Opening.
  useEffect(() => {
    const settle = (event) => { if (event.persisted) setBusy(""); };
    window.addEventListener("pageshow", settle);
    return () => window.removeEventListener("pageshow", settle);
  }, []);

  const open = async (path) => {
    setBusy(path);
    setError("");
    try {
      const data = await fetchJson(address(path), { cache: "no-store" });
      if (!data?.url) throw new Error("No address to open");
      window.location.assign(data.url);
    } catch {
      setBusy("");
      setError("Could not reach Stripe. Please try again.");
    }
  };

  const check = async () => {
    setBusy("check");
    setError("");
    try {
      await refreshUser?.();
    } catch {
      setError("Could not check Stripe. Please try again.");
    } finally {
      setBusy("");
    }
  };

  const disconnect = async () => {
    try {
      await fetchJson(address("stripe/disconnect"), { method: "POST", cache: "no-store" });
    } catch {
      throw new Error("Could not reach Stripe. Please try again.");
    }
    await refreshUser?.();
  };

  const opener = (path, name, className = "") => (
    <StateButton state={busy === path ? "busy" : "idle"} words={[name, "Opening"]} className={className} onClick={() => { if (!busy) open(path); }} />
  );
  const checker = <StateButton state={busy === "check" ? "busy" : "idle"} words={["Check again", "Checking"]} about="with Stripe" onClick={() => { if (!busy) check(); }} />;
  const note = error ? { text: error, error: true } : message;

  return (
    <>
      <AppRow
        mark={<SiStripe className="stripe" />}
        name="Stripe"
        state={word}
        tone={tone}
        action={key === "ready" ? opener("stripe/dashboard-link", "Open Stripe")
          : key === "pending" ? opener("stripe/connect-url", "Resume setup")
          : key === "unknown" ? checker
          : (
            <button type="button" className="product-button" aria-expanded={choosing} onClick={() => setChoosing((value) => !value)}>
              Connect <span className="ui-sr">Stripe</span>
            </button>
          )}
        more={note?.text || choosing || key !== "none" ? (
          <>
            <Said {...note} />
            {key === "none" && choosing ? (
              <div>
                <p className="ui-hint">Stripe opens in this tab and brings you back here.</p>
                <div className="set-actions">
                  {opener("stripe/oauth/connect", "Link existing account")}
                  {opener("stripe/connect-url", "Create account")}
                </div>
              </div>
            ) : null}
            {key !== "none" ? (
              <>
                {user?.stripe_account_id ? <Facts><Fact label="Stripe account">{user.stripe_account_id}</Fact></Facts> : null}
                <div className="set-actions">
                  {key === "unknown" ? null : checker}
                  {user?.stripe_account_id ? (
                    <button type="button" className="product-button danger" onClick={() => setAsk({
                      title: "Disconnect Stripe?",
                      text: "You won't be able to send invoices from RetainAI until you connect again. Your Stripe account, its payments and its payouts stay as they are.",
                      act: "Disconnect", acting: "Disconnecting", keep: "Stay connected", run: disconnect,
                    })}>Disconnect <span className="ui-sr">Stripe</span></button>
                  ) : null}
                </div>
              </>
            ) : null}
          </>
        ) : null}
      >
        <p>{LINES[key]}</p>
      </AppRow>
      <ConfirmDialog ask={ask} onClose={() => setAsk(null)} />
    </>
  );
}
