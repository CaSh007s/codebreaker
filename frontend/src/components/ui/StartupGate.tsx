"use client";

import { useEffect, useState, type ReactNode } from "react";
import { API_BASE_URL } from "@/lib/api";
import LoadingOverlay from "./LoadingOverlay";

export default function StartupGate({ children }: { children: ReactNode }) {
  const [waiting, setWaiting] = useState(true);
  const [canContinueOffline, setCanContinueOffline] = useState(false);

  useEffect(() => {
    if (!waiting) return;
    const controller = new AbortController();
    let retry: ReturnType<typeof setTimeout>;
    const continueOffline = () => setWaiting(false);

    async function checkBackend() {
      if (!navigator.onLine) {
        continueOffline();
        return;
      }
      try {
        const response = await fetch(`${API_BASE_URL}/wakeup`, {
          cache: "no-store",
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
        });
        if (response.ok && (await response.json()).status === "ok") {
          if (!controller.signal.aborted) setWaiting(false);
          return;
        }
      } catch {
        // Render may need several attempts during a cold start.
      }
      if (!controller.signal.aborted) {
        setCanContinueOffline(true);
        retry = setTimeout(checkBackend, 3000);
      }
    }

    void checkBackend();
    window.addEventListener("offline", continueOffline);
    return () => {
      controller.abort();
      clearTimeout(retry);
      window.removeEventListener("offline", continueOffline);
    };
  }, [waiting]);

  return waiting
    ? <LoadingOverlay onContinueOffline={canContinueOffline ? () => setWaiting(false) : undefined} />
    : children;
}
