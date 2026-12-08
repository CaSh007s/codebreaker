"use client";

import { useEffect, useState, type ReactNode } from "react";
import { API_BASE_URL } from "@/lib/api";
import { useGameStore } from "@/store/useGameStore";
import PlayScreen from "@/components/game/PlayScreen";
import LoadingOverlay from "./LoadingOverlay";

const offlineKey = "codebreaker_offline_session";

async function backendReady(signal: AbortSignal) {
  if (!navigator.onLine) return false;
  try {
    const response = await fetch(`${API_BASE_URL}/wakeup`, { cache: "no-store", signal });
    return response.ok && (await response.json()).status === "ok";
  } catch {
    return false;
  }
}

export default function StartupGate({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<"startup" | "offline" | "online">("startup");
  const [available, setAvailable] = useState(false);
  const [failed, setFailed] = useState(false);

  function playOffline() {
    if (!sessionStorage.getItem(offlineKey)) useGameStore.getState().setView("landing");
    sessionStorage.setItem(offlineKey, "1");
    useGameStore.setState({ offlineSession: true, menuState: "single" });
    setMode("offline");
  }

  useEffect(() => {
    if (mode === "online") return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let checking = false;
    async function check() {
      if (checking) return;
      clearTimeout(timer);
      if (mode === "startup" && sessionStorage.getItem(offlineKey)) {
        playOffline();
        return;
      }
      checking = true;
      const ready = await backendReady(AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]));
      checking = false;
      if (controller.signal.aborted) return;
      if (mode === "startup" && ready) {
        setMode("online");
        return;
      }
      setAvailable(ready);
      setFailed(!ready);
      timer = setTimeout(check, mode === "offline" ? 10000 : 3000);
    }
    void check();
    window.addEventListener("online", check);
    window.addEventListener("offline", check);
    return () => {
      controller.abort();
      clearTimeout(timer);
      window.removeEventListener("online", check);
      window.removeEventListener("offline", check);
    };
  }, [mode]);

  async function returnOnline() {
    const ready = await backendReady(AbortSignal.timeout(10000));
    const { view, status } = useGameStore.getState();
    if (!ready || (view === "game" && status === "active")) {
      setAvailable(ready);
      return;
    }
    sessionStorage.removeItem(offlineKey);
    window.location.replace("/");
  }

  if (mode === "offline") return <PlayScreen returnOnline={available ? returnOnline : undefined} />;
  if (mode === "startup") return <LoadingOverlay onContinueOffline={failed ? playOffline : undefined} />;
  return children;
}
