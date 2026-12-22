import { workspaceRequest } from "../workspaceRequest";
import React, { Suspense, cloneElement, useEffect, useState } from "react";
import { Navigate, useLocation } from "react-router";
import { apiUrl } from "../apiBase";
import { allowHeldDrafts } from "../businessProfile";
import { clearClientCache } from "../clientCache";
import { writeLocal } from "../browserStorage";
import { useSettings } from "./SettingsContext";
import { useKeepPlace } from "./AuthPage";
import SignOutGate from "./SignOutGate";
import WorkspaceFrame, { LateText } from "./WorkspaceFrame";

export default function ProtectedRoute({ children }) {
  return <SignOutGate workspace><SessionCheck>{children}</SessionCheck></SignOutGate>;
}

function SessionCheck({ children }) {
  const location = useLocation();
  const { setUser } = useSettings();
  const [status, setStatus] = useState("checking");
  const [authenticatedUser, setAuthenticatedUser] = useState(null);
  const [retryKey, setRetryKey] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const [since] = useState(() => Date.now());
  useKeepPlace(retrying);

  useEffect(() => {
    let active = true;
    const verify = async () => {
      let response = null;
      let networkError = null;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          response = await workspaceRequest(apiUrl("session"), {
            credentials: "include",
            cache: "no-store",
          });
          networkError = null;
        } catch (error) {
          networkError = error;
        }
        if (!active) return;
        if (response?.ok) break;
        const retryable = networkError || !response || response.status >= 500;
        if (attempt === 0 && retryable) {
          await new Promise((resolve) => setTimeout(resolve, 350));
        }
      }

      if (networkError || !response || response.status >= 500) {
        const error = new Error("session_unavailable");
        error.kind = "unavailable";
        throw error;
      }
      if (response.status === 401 || response.status === 403) {
        const error = new Error("not_authenticated");
        error.kind = "anonymous";
        throw error;
      }
      if (!response.ok) {
        const error = new Error(`session_check_failed_${response.status}`);
        error.kind = "unavailable";
        throw error;
      }
      return response.data;
    };
    verify()
      .then(async (data) => {
        if (!active) return;
        if (!data?.authenticated || !data?.user) {
          const error = new Error("not_authenticated");
          error.kind = "anonymous";
          throw error;
        }
        if (data?.user) {
          let ownerAllowed = Boolean(data.user.platformOwner);
          try {
            const ownerResponse = await workspaceRequest(apiUrl("owner/access"), {
              credentials: "include",
              cache: "no-store",
            });
            if (ownerResponse.ok) {
              const ownerData = ownerResponse.data;
              ownerAllowed = Boolean(ownerData.allowed);
            }
          } catch {}
          if (!active) return;
          const verifiedUser = { ...data.user, platformOwner: ownerAllowed };
          writeLocal("user", JSON.stringify(verifiedUser));
          setAuthenticatedUser(verifiedUser);
        }
        allowHeldDrafts();
        setStatus("authenticated");
      })
      .catch((error) => {
        if (!active) return;
        if (error?.kind === "anonymous") {
          clearClientCache();
          setUser(null);
          setAuthenticatedUser(null);
          setStatus("anonymous");
          return;
        }
        setStatus("unavailable");
        setRetrying(false);
      });
    return () => {
      active = false;
    };
  }, [retryKey, setUser]);

  const waiting = <WorkspaceFrame><LateText since={since}>Securing your workspace…</LateText></WorkspaceFrame>;

  if (status === "checking") return waiting;
  if (status === "unavailable") {
    return (
      <WorkspaceFrame>
        <div role="alert">
          <h1>We could not reach your workspace</h1>
          <p>Your session has not been cleared. Check your connection, then try again.</p>
        </div>
        <button
          className="product-button primary"
          type="button"
          disabled={retrying}
          onClick={() => {
            setRetrying(true);
            setRetryKey((value) => value + 1);
          }}
        >
          {retrying ? "Trying again…" : "Try again"}
        </button>
        {retryKey > 0 && !retrying ? <p key={retryKey} role="status">We tried again just now and still can't reach it.</p> : null}
      </WorkspaceFrame>
    );
  }
  if (status !== "authenticated") return <Navigate to="/login" state={{ from: location }} replace />;
  // The workspace's own code loads here, behind the same frame.
  return <Suspense fallback={waiting}>{cloneElement(children, { authenticatedUser })}</Suspense>;
}
