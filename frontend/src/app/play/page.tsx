"use client";

import { useState, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useGameStore } from "@/store/useGameStore";
import { api } from "@/lib/api";
import LoadingOverlay from "@/components/ui/LoadingOverlay";
import PlayScreen from "@/components/game/PlayScreen";

export default function Home() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [entryReady, setEntryReady] = useState(false);
  const singleMode = searchParams.get("mode") === "single";

  useEffect(() => {
    const gameStore = useGameStore.getState();
    if (singleMode) {
      gameStore.setMenuState("single");
      if (gameStore.view === "game") gameStore.setView("landing");
    } else if (gameStore.view === "landing") {
      gameStore.setMenuState("main");
    }
    let active = true;
    const frame = requestAnimationFrame(async () => {
      if (sessionStorage.getItem("codebreaker_entry_access")) {
        setEntryReady(true);
        return;
      }
      const account = await api.getCurrentAccount().catch(() => null);
      if (!active) return;
      if (account) setEntryReady(true);
      else router.replace("/");
    });
    return () => {
      active = false;
      cancelAnimationFrame(frame);
    };
  }, [router, singleMode]);

  if (!entryReady) return <LoadingOverlay />;

  return <PlayScreen />;
}
