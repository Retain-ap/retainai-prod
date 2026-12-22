import React, { useEffect } from "react";
import { useParams } from "react-router";
import { apiUrl } from "../apiBase";

export default function ReferralRedirect() {
  const {code = ""} = useParams();
  const destination = /^[a-z0-9][a-z0-9-]{2,39}$/.test(code) ? apiUrl(`partners/r/${code}`) : "/partners";
  useEffect(() => { window.location.replace(destination); }, [destination]);
  return <main className="auth-gate"><p>Opening RetainAI…</p><a className="product-button" href={destination}>Continue</a></main>;
}
