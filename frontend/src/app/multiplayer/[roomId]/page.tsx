"use client";

import { type ReactNode, useState, useEffect, useRef } from "react";
import { useParams, useSearchParams, useRouter } from "next/navigation";
import Link from "next/link";
import { motion, AnimatePresence } from "framer-motion";
import { useSocket } from "@/hooks/useSocket";
import {
  Board,
  Keyboard,
  FeedbackDots,
  AnimatedHeading,
  HowToPlayModal,
  AbandonMissionModal,
} from "@/components/game/SharedGameUI";
import ChatPanel from "@/components/game/ChatPanel";
import { useChatStore } from "@/store/useChatStore";
import { useQuery } from "@tanstack/react-query";
import FriendChallenges from "@/components/social/FriendChallenges";
import { api } from "@/lib/api";
import { avatarUrl } from "@/lib/avatar";

interface Player {
  player_id: string; // Persistent ID
  connected: boolean;
  connection_status?: "connected" | "disconnected" | "reconnected";
  username: string;
  avatar: string;
  is_ready: boolean;
  progress: {
    bulls: number;
    cows: number;
    attempts: number;
    last_feedback?: string[];
    guesses: { guess: string; feedback: string[] }[];
    hints_used: number;
    last_points_earned: number;
  };
  points: number;
}

interface Hint {
  position: number;
  digit: string;
}

interface RoomData {
  room_id: string;
  host_id?: string;
  players: Record<string, Player>;
  config: {
    mode: string;
    level: number;
  };
  status: string;
  started_at?: string;
  replay_requests: string[]; // IDs of players who want a rematch
  winner_sid?: string;
  winner_pid?: string;
  resigned_sid?: string;
  resigned_pid?: string;
  end_reason?: "solved" | "resignation";
  target?: string;
}

export default function MultiplayerRoom() {
  const { roomId } = useParams() as { roomId: string };
  return <Room key={roomId} roomId={roomId} />;
}

function Room({ roomId }: { roomId: string }) {
  const searchParams = useSearchParams();
  const router = useRouter();
  const {
    isConnected,
    socket,
    lastRoomData,
    lastError,
    emitEvent,
    sendMessage,
    sendEmoji,
    hintsRevealed,
  } = useSocket(roomId);

  const toggleOpen = useChatStore((state) => state.toggleOpen);
  const unreadCount = useChatStore((state) => state.unreadCount);

  const [view, setView] = useState<"setup" | "lobby" | "game">(
    "setup",
  );
  const [username, setUsername] = useState("");
  const [avatarSeed, setAvatarSeed] = useState("");
  const [roomData, setRoomData] = useState<RoomData | null>(null);
  const [isReady, setIsReady] = useState(false);
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const pendingGuess = useRef<{
    value: string;
    attempt: number;
    startedAt: RoomData["started_at"];
    cleanup: () => void;
  } | null>(null);
  const [guessWarning, setGuessWarning] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showHowToPlay, setShowHowToPlay] = useState(false);
  const [showAbandonConfirm, setShowAbandonConfirm] = useState(false);
  const [playerId, setPlayerId] = useState<string>("");
  const mode = searchParams.get("mode") || "standard";
  const level = parseInt(searchParams.get("level") || "4"); // Default mission length is 4
  const repeats = searchParams.get("repeats") === "true";
  const challengeId = searchParams.get("challenge");
  const returnToRoom = `/multiplayer/${encodeURIComponent(roomId)}${challengeId ? `?challenge=${encodeURIComponent(challengeId)}` : ""}`;
  const signInHref = `/?returnTo=${encodeURIComponent(returnToRoom)}`;
  const account = useQuery({ queryKey: ["room-account", roomId], queryFn: api.getCurrentAccount, retry: false });
  const user = account.data?.user;

  useEffect(() => {
    const inGameView = view === "game";
    const active = inGameView && roomData?.status !== "finished";
    window.dispatchEvent(new CustomEvent("codebreaker-mission-state", { detail: { active, inGameView } }));
    return () => {
      window.dispatchEvent(new CustomEvent("codebreaker-mission-state", { detail: { active: false, inGameView: false } }));
    };
  }, [roomData?.status, view]);

  // Session Management
  useEffect(() => {
    let pid = sessionStorage.getItem("codebreaker_player_id");
    if (!pid) {
      pid = `OP_${crypto.randomUUID()}`;
      sessionStorage.setItem("codebreaker_player_id", pid);
    }
    setTimeout(() => setPlayerId(pid), 0);

    // Try to recover codename/avatar
    const savedCodename = sessionStorage.getItem(`cb_codename_${roomId}`);
    const savedAvatar = sessionStorage.getItem(`cb_avatar_${roomId}`);
    const rememberedCodename = localStorage.getItem("codebreaker_guest_name") ||
      (sessionStorage.getItem("codebreaker_entry_access") === "guest" ? localStorage.getItem("codebreaker_operative")?.trim() : "");
    const suggestedCodename = savedCodename || rememberedCodename;
    const savedAvatarSeed = savedAvatar?.match(/seed=([^&]+)/)?.[1];
    const suggestedAvatarSeed = savedAvatarSeed || (suggestedCodename ? `${suggestedCodename}-${crypto.randomUUID()}` : "");
    if (suggestedCodename || suggestedAvatarSeed) {
      setTimeout(() => {
        if (suggestedCodename) setUsername(suggestedCodename);
        if (suggestedAvatarSeed) setAvatarSeed(suggestedAvatarSeed);
      }, 0);
    }
  }, [roomId]);

  const getAvatarUrl = (seed: string) => {
    const styles = ["pixel-art", "adventurer", "bottts", "fun-emoji", "lorelei", "notionists"];
    const styleIndex = Array.from(seed).reduce((total, character) => total + character.charCodeAt(0), 0) % styles.length;
    return avatarUrl(seed, styles[styleIndex]);
  };

  // Initialize room or join existing
  useEffect(() => {
    if (isConnected && socket && playerId) {
      const savedCodename = sessionStorage.getItem(`cb_codename_${roomId}`);
      const savedAvatar = sessionStorage.getItem(`cb_avatar_${roomId}`);

      const playerInfo = {
        player_id: playerId,
        token: getSessionToken(),
        username: savedCodename || "",
        avatar: savedAvatar || "",
      };

      if (searchParams.has("mode") && !challengeId) {
        emitEvent("init_room", {
          room_id: roomId,
          config: { mode, level, allow_repeats: repeats },
          join_as_account: !api.isLocalAccount(),
          challenge_id: challengeId,
          player_info: playerInfo, // Send player info too in case we are re-initializing
        });
      } else {
        emitEvent("join_room", {
          room_id: roomId,
          join_as_account: !api.isLocalAccount(),
          challenge_id: challengeId,
          player_info: playerInfo,
        });
      }
    }
  }, [
    isConnected,
    socket,
    roomId,
    mode,
    level,
    repeats,
    challengeId,
    searchParams,
    emitEvent,
    playerId,
  ]);

  // Handle room updates and view transitions
  useEffect(() => {
    if (
      lastRoomData &&
      typeof lastRoomData === "object" &&
      "room_id" in lastRoomData &&
      lastRoomData.room_id === roomId
    ) {
      const data = lastRoomData as unknown as RoomData;
      requestAnimationFrame(() => {
        setRoomData(data);
        const pending = pendingGuess.current;
        if (pending && (
          data.status !== "playing" ||
          data.started_at !== pending.startedAt ||
          data.players[playerId]?.progress.guesses[pending.attempt]?.guess === pending.value
        )) {
          pending.cleanup();
          pendingGuess.current = null;
          setIsSubmitting(false);
        }

        // Auto-transition view if we are already in the player list
        if (playerId && data.players[playerId]) {
          if (data.status === "playing" || data.status === "finished") {
            setView("game");
          } else if (data.status === "waiting") {
            if (challengeId) {
              if (api.isLocalAccount()) void api.markNotificationRead(challengeId);
              window.history.replaceState(null, "", `/multiplayer/${encodeURIComponent(roomId)}`);
              window.dispatchEvent(new Event("codebreaker-social-changed"));
            }
            setView("lobby");
          }
        }

      });
    }
  }, [lastRoomData, roomId, playerId, challengeId]);

  // Sync Ready Status after refresh
  useEffect(() => {
    if (roomData && playerId && roomData.players[playerId]) {
      const serverReady = roomData.players[playerId].is_ready;
      if (serverReady !== isReady) {
        setTimeout(() => setIsReady(serverReady), 0);
      }
    }
  }, [roomData, playerId, isReady]);

  // Handle errors
  useEffect(() => {
    if (lastError) {
      let msg = "";
      if (typeof lastError === "string") {
        msg = lastError;
      } else if (typeof lastError === "object" && "message" in lastError) {
        msg = lastError.message as string;
      }

      if (msg === "Room is full") {
        router.push("/multiplayer/full");
      } else if (msg && msg !== "Room not found") {
        requestAnimationFrame(() => {
          setError(msg || "AN_ERROR_OCCURRED");
        });
      }
    }
  }, [lastError, router]);

  useEffect(() => {
    if (!guessWarning || !isConnected) return;
    const timer = window.setTimeout(() => setGuessWarning(false), 7_000);
    return () => window.clearTimeout(timer);
  }, [guessWarning, isConnected, roomId]);

  useEffect(() => () => {
    pendingGuess.current?.cleanup();
    pendingGuess.current = null;
  }, [roomId]);

  const handleSetupComplete = () => {
    if (!isConnected || !roomData || !playerId) {
      setError("WAITING_FOR_CONNECTION");
      return;
    }
    if (!username.trim()) {
      setError("ENTER_OPERATIVE_CODENAME");
      return;
    }
    const finalAvatar = getAvatarUrl(avatarSeed || username);

    // Persist identity for this room
    sessionStorage.setItem(`cb_codename_${roomId}`, username);
    sessionStorage.setItem(`cb_avatar_${roomId}`, finalAvatar);

    emitEvent("setup_player", {
      room_id: roomId,
      player_info: {
        player_id: playerId,
        token: getSessionToken(),
        username,
        avatar: finalAvatar,
      },
    });
    setError("");
  };

  useEffect(() => {
    if (!user || !isConnected || roomData?.status !== "waiting" || !playerId || roomData.players[playerId]) return;
    const avatar = user.avatar_url || getAvatarUrl(user.username);
    const localChallenge = challengeId && api.isLocalAccount();
    if (localChallenge && !api.hasLocalChallenge(challengeId, roomId)) {
      return;
    }
    sessionStorage.setItem(`cb_codename_${roomId}`, user.username);
    sessionStorage.setItem(`cb_avatar_${roomId}`, avatar);
    emitEvent("setup_player", {
      room_id: roomId,
      challenge_id: localChallenge ? undefined : challengeId,
      player_info: { player_id: playerId, token: getSessionToken(), username: user.username, avatar },
    });
  }, [user, challengeId, isConnected, roomData, playerId, roomId, emitEvent]);

  const localInviteExpired = challengeId && user && api.isLocalAccount() && !api.hasLocalChallenge(challengeId, roomId);
  let entryMessage = "Joining waiting room…";
  if (challengeId && account.data === null) entryMessage = "Sign in to accept this challenge.";
  if (challengeId && account.isError) entryMessage = "Could not check your sign-in. Reopen the invite to try again.";
  if (localInviteExpired) entryMessage = "Challenge has expired.";

  const toggleReady = () => {
    const nextReady = !isReady;
    emitEvent("toggle_ready", { room_id: roomId, is_ready: nextReady });
  };

  const copyLink = async () => {
    const cleanUrl = `${window.location.origin}/multiplayer/${roomId}`;
    try {
      await navigator.clipboard.writeText(cleanUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Could not copy link. Copy the room URL from your address bar.");
    }
  };

  const submitGuess = (guess: string) => {
    const progress = roomData?.players[playerId]?.progress;
    if (pendingGuess.current || !socket?.connected || roomData?.status !== "playing" || !progress) return;
    const finish = (unconfirmed: boolean) => {
      if (pendingGuess.current !== pending) return;
      pending.cleanup();
      pendingGuess.current = null;
      setIsSubmitting(false);
      if (unconfirmed) setGuessWarning(true);
    };
    // A saved guess can outlive either the acknowledgement or the board update.
    const sync = () => {
      if (pendingGuess.current === pending && socket.connected && document.visibilityState === "visible") {
        socket.volatile.emit("sync_guess", { room_id: roomId });
      }
    };
    let syncAfterAck: number | undefined;
    const timeout = window.setTimeout(() => finish(true), 10_000);
    const retry = window.setInterval(sync, 1_250);
    const pending = {
      value: guess,
      attempt: progress.guesses.length,
      startedAt: roomData.started_at,
      cleanup: () => {
        window.clearTimeout(timeout);
        window.clearTimeout(syncAfterAck);
        window.clearInterval(retry);
        document.removeEventListener("visibilitychange", sync);
      },
    };
    pendingGuess.current = pending;
    document.addEventListener("visibilitychange", sync);
    setIsSubmitting(true);
    socket.timeout(10_000).emit("submit_guess", { room_id: roomId, guess }, (err: Error | null, result?: { ok: boolean }) => {
      if (err || pendingGuess.current !== pending) return;
      if (!result?.ok) {
        finish(false);
      } else {
        syncAfterAck = window.setTimeout(sync, 150);
      }
    });
  };

  const handleGetHint = () => {
    const targetLength = roomData?.config.level || 4;
    const maxHints = Math.floor(targetLength / 2);
    const me = roomData?.players[playerId];
    const hintsUsed = me?.progress.hints_used || 0;

    if (hintsUsed >= maxHints || !isConnected || roomData?.status !== "playing") return;
    emitEvent("get_hint", {
      room_id: roomId,
      revealed_indices: hintsRevealed.map((h) => h.position),
    });
  };

  if (lastError?.message === "Room not found") {
    return (
      <main className="relative grid min-h-dvh place-items-center bg-[#0a0a0b] px-5 py-24 text-center text-slate-100 sm:px-10">
        <BinaryBackground />
        <section aria-labelledby="room-unavailable" className="relative w-full max-w-sm space-y-6">
          <div role="status" className="space-y-3">
            <h1 id="room-unavailable" className="font-serif text-3xl font-bold uppercase tracking-wide text-[#cf6679] sm:text-4xl">Room unavailable</h1>
            <p className="font-mono text-sm leading-relaxed text-slate-300">Ask the host for a fresh room link to join their game.</p>
          </div>
          <Link href="/play" className="flex min-h-12 w-full items-center justify-center rounded-lg border border-[#3a3a3c] bg-white/5 px-4 font-mono text-xs font-bold uppercase tracking-widest text-slate-300 transition-colors hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-[#538d4e]">Return to base</Link>
        </section>
      </main>
    );
  }

  return (
    <main
      className={`relative flex h-dvh w-full flex-col bg-[#0a0a0b] text-slate-100 items-center selection:bg-[#538d4e]/30 p-2 sm:p-4 ${view === "game" ? "justify-start overflow-hidden" : "overflow-y-auto"}`}
    >
      <BinaryBackground />
      {guessWarning && (
        <div role="alert" className="pointer-events-none fixed inset-x-4 bottom-6 z-200 mx-auto w-fit max-w-[calc(100%-2rem)] rounded-lg border border-amber-400/40 bg-black/95 px-4 py-3 text-center text-sm text-amber-200 shadow-lg">
          Could not confirm guess. Check your connection before retrying.
        </div>
      )}
      {(!isConnected || (error && view !== "setup")) && (
        <div role="status" className="fixed top-2 z-150 rounded bg-black/90 px-4 py-2 text-xs text-amber-300">
          {!isConnected ? "Connecting to game server…" : error}
        </div>
      )}

      <AnimatePresence>
        {showHowToPlay && (
          <HowToPlayModal onClose={() => setShowHowToPlay(false)} />
        )}
        {showAbandonConfirm && (
          <AbandonMissionModal
            onClose={() => setShowAbandonConfirm(false)}
            onConfirm={() => {
              setShowAbandonConfirm(false);
              emitEvent("surrender", { room_id: roomId });
            }}
          />
        )}
      </AnimatePresence>

      <AnimatePresence mode="wait">
        {view === "setup" && (user || challengeId || account.isPending) && (
          <div className="z-10 my-auto space-y-4 text-center">
            <p role="status">{error || entryMessage}</p>
            {challengeId && account.data === null && <Link href={signInHref} className="inline-block p-3 text-[#9bdb68] underline">Sign in to join</Link>}
          </div>
        )}
        {view === "setup" && !user && !challengeId && !account.isPending && (
          <motion.div
            key="setup"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95 }}
            className="z-10 w-full max-w-sm my-auto shrink-0 py-4"
          >
            <UserSetup
              username={username}
              setUsername={setUsername}
              avatarSeed={avatarSeed}
              setAvatarSeed={setAvatarSeed}
              onComplete={handleSetupComplete}
              error={error}
              getAvatarUrl={getAvatarUrl}
              disabled={!isConnected || !roomData || !playerId}
            />
            {account.data === null && !searchParams.has("mode") && (
              <Link href={signInHref} className="mt-3 block p-3 text-center text-xs text-[#9bdb68] underline">Sign in to join</Link>
            )}
          </motion.div>
        )}

        {view === "lobby" && (
          <motion.div
            key="lobby"
            initial={{ opacity: 0, scale: 1.1 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, y: -20 }}
            className="z-10 w-full max-w-sm my-auto shrink-0 py-4"
          >
            <Lobby
              roomData={roomData}
              isReady={isReady}
              toggleReady={toggleReady}
              roomId={roomId}
              copyLink={copyLink}
              copied={copied}
              myPlayerId={playerId}
              inviteControl={user && (roomData?.host_id === user.user_id || (api.isLocalAccount() && searchParams.has("mode"))) && (
                <FriendChallenges roomId={roomId} initialFriend={searchParams.get("friend")}
                  locked={!isConnected || Object.keys(roomData?.players || {}).length >= 2} />
              )}
            />

          </motion.div>
        )}

        {view === "game" && roomData && (
          <div key="game" className="z-10 w-full h-full flex flex-col">
            {/* Full-width Heading & Centered Buttons (Extreme Vertical Compression) */}
            <div className="w-full flex flex-col items-center pt-0 pb-1 shrink-0">
              <AnimatedHeading text="CODEBREAKER" />

              {/* Desktop-only Centered Utility Buttons */}
              <div className="hidden sm:flex items-center gap-6 mt-1 pb-1">
                {(() => {
                  const targetLength = roomData.config.level || 4;
                  const maxHints = Math.floor(targetLength / 2);
                  const hintsUsed =
                    roomData.players[playerId || ""]?.progress.hints_used || 0;
                  const isLimitReached = hintsUsed >= maxHints;

                    return (
                      <button
                        onClick={(e) => {
                          e.currentTarget.blur();
                          handleGetHint();
                        }}
                        disabled={isLimitReached}
                        className={`px-4 py-2 font-mono text-xs border rounded-lg transition-all uppercase tracking-widest shadow-[0_0_15px_rgba(83,141,78,0.1)] hover:scale-105 active:scale-95 ${isLimitReached ? "opacity-30 border-white/10 text-white/30 cursor-not-allowed" : "text-[#538d4e] border-[#538d4e]/30 bg-[#538d4e]/5 hover:bg-[#538d4e]/20"}`}
                      >
                        {isLimitReached
                          ? "[HINT_LIMIT_REACHED]"
                          : `[GET_HINT] (${hintsUsed}/${maxHints})`}
                      </button>
                    );
                })()}
                <button
                  onClick={(e) => {
                    e.currentTarget.blur();
                    setShowHowToPlay(true);
                  }}
                  className="px-4 py-2 font-mono text-xs text-blue-400 border border-blue-400/30 bg-blue-400/5 hover:bg-blue-400/20 rounded-lg transition-all tracking-widest shadow-[0_0_15px_rgba(96,165,250,0.1)] hover:scale-105 active:scale-95"
                >
                  [FIELD_MANUAL]
                </button>
                <button
                  onClick={(e) => {
                    e.currentTarget.blur();
                    setShowAbandonConfirm(true);
                  }}
                  className="px-6 py-2 font-mono text-xs text-black bg-[#cf6679] hover:bg-[#cf6679]/90 rounded-lg transition-all uppercase font-bold tracking-widest shadow-[0_0_20px_rgba(207,102,121,0.2)] hover:scale-105 active:scale-95"
                >
                  SURRENDER
                </button>
                <button
                  onClick={(e) => {
                    e.currentTarget.blur();
                    toggleOpen();
                  }}
                  className="relative px-4 py-2 font-mono text-xs text-yellow-500 border border-yellow-500/30 bg-yellow-500/5 hover:bg-yellow-500/20 rounded-lg transition-all tracking-widest shadow-[0_0_15px_rgba(234,179,8,0.1)] hover:scale-105 active:scale-95 flex items-center gap-2"
                >
                  [CHAT]
                  {unreadCount > 0 && (
                    <span className="absolute -top-1 -right-1 w-4 h-4 bg-red-500 text-white text-[8px] flex items-center justify-center rounded-full animate-bounce">
                      {unreadCount}
                    </span>
                  )}
                </button>
              </div>
            </div>

            {/* Constrained Mission Area */}
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              className="w-full max-w-5xl mx-auto flex-1 flex flex-col min-h-0"
            >
              <GameView
                key={`${roomData.started_at ?? "unknown-round"}-${roomData.status}`}
                roomData={roomData}
                mySid={playerId} // Use persistent playerId for identification in UI
                onSubmitGuess={submitGuess}
                onExit={() => setShowAbandonConfirm(true)}
                onShowHelp={() => setShowHowToPlay(true)}
                hintsRevealed={hintsRevealed}
                onHint={handleGetHint}
                toggleChat={toggleOpen}
                unreadCount={unreadCount}
                isSubmitting={isSubmitting}
                inputBlocked={!isConnected || showHowToPlay || showAbandonConfirm}
              />
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Full-Screen Game Over Splash Evolution */}
      <AnimatePresence>
        {view === "game" && roomData && roomData.status === "finished" && (
          <motion.div
            initial={roomData.end_reason === "solved" ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className={`fixed inset-0 overflow-y-auto flex items-start justify-center bg-[#0a0a0b]/90 backdrop-blur-xl p-4 sm:p-8 ${roomData.end_reason === "solved" ? "z-210" : "z-100"}`}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.9, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              transition={{ delay: roomData.end_reason === "solved" ? 0 : 0.2, duration: 0.5, ease: "easeOut" }}
              className="bg-[#121213]/50 border border-white/10 p-6 sm:p-12 rounded-[2.5rem] text-center space-y-10 max-w-2xl w-full shadow-[0_0_50px_rgba(0,0,0,0.5)] border-t-white/20"
            >
              {(() => {
                const isWinner = roomData.winner_pid === playerId;
                const hasResigned = roomData.resigned_pid === playerId;
                const me = roomData.players[playerId || ""];
                return (
                  <div className="space-y-10 flex flex-col items-center">
                    <div className="space-y-4 w-full flex flex-col items-center">
                      <h2
                        className={`w-full text-[clamp(0.8rem,3.5vw,1.4rem)] sm:text-[clamp(1rem,4vw,1.8rem)] font-serif font-black tracking-tight uppercase leading-tight text-center relative -left-1 ${
                          roomData.end_reason === "resignation"
                            ? hasResigned
                              ? "text-orange-500 drop-shadow-[0_0_25px_rgba(249,115,22,0.5)]"
                              : "text-[#538d4e] drop-shadow-[0_0_25px_rgba(83,141,78,0.5)]"
                            : isWinner
                              ? "text-[#538d4e] drop-shadow-[0_0_25px_rgba(83,141,78,0.5)]"
                              : "text-[#cf6679] drop-shadow-[0_0_25px_rgba(207,102,121,0.5)]"
                        }`}
                      >
                        {roomData.end_reason === "resignation"
                          ? hasResigned
                            ? "MISSION_ABANDONED"
                            : "UPLINK_SECURED_BY_FORFEIT"
                          : isWinner
                            ? "ENCRYPTION_SUCCESS"
                            : "INTERCEPTED_BY_ENEMY"}
                      </h2>

                      <div className="flex flex-col items-center gap-1">
                        <p className="text-[#565758] font-mono text-xs sm:text-sm uppercase tracking-[0.4em] opacity-80 text-center">
                          {roomData.end_reason === "resignation"
                            ? hasResigned
                              ? "Desertion_Logged_To_Base"
                              : "Hostile_Operative_Fled"
                            : isWinner
                              ? "Mission_Complete"
                              : "Operative_Down"}
                        </p>

                        <div className="w-full max-w-sm bg-white/5 border border-white/10 rounded-2xl p-4 sm:p-5 backdrop-blur-md mt-6">
                          <div className="grid grid-cols-2 gap-4 divide-x divide-white/10">
                            {/* YOU */}
                            <div className="flex flex-col items-center gap-2">
                              <span className="text-[#538d4e] font-mono text-[7px] font-black uppercase tracking-[0.2em] opacity-80">
                                YOU // {me?.username}
                              </span>
                              <div className="space-y-0 text-center">
                                <p className="text-xl sm:text-2xl font-black text-white font-mono leading-none">
                                  {me?.points || 0}
                                </p>
                                <p className="text-[#538d4e] font-mono text-[9px] font-bold mt-1">
                                  +{me?.progress.last_points_earned || 0} PTS
                                </p>
                              </div>
                            </div>

                            {/* OPPONENT */}
                            {(() => {
                              const opponent = Object.values(roomData.players).find(p => p.player_id !== playerId);
                              return (
                                <div className="flex flex-col items-center gap-2">
                                  <span className="text-[#cf6679] font-mono text-[7px] font-black uppercase tracking-[0.2em] opacity-80">
                                    OPPONENT // {opponent?.username || "UNKNOWN"}
                                  </span>
                                  <div className="space-y-0 text-center">
                                    <p className="text-xl sm:text-2xl font-black text-white font-mono leading-none">
                                      {opponent?.points || 0}
                                    </p>
                                    <p className="text-[#cf6679] font-mono text-[9px] font-bold mt-1">
                                      +{opponent?.progress.last_points_earned || 0} PTS
                                    </p>
                                  </div>
                                </div>
                              );
                            })()}
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="py-10 border-y border-white/5 relative">
                      <div className="absolute inset-x-0 top-0 h-px bg-linear-to-r from-transparent via-white/10 to-transparent" />
                      <div className="absolute inset-x-0 bottom-0 h-px bg-linear-to-r from-transparent via-white/10 to-transparent" />

                      <span className="block text-[#565758] font-mono text-[10px] uppercase tracking-widest mb-6 opacity-60">
                        Final Target Cipher
                      </span>
                      <div className="flex justify-center gap-3 sm:gap-4">
                        {roomData.target?.split("").map((digit, i) => (
                          <div
                            key={i}
                            className="w-12 h-12 sm:w-16 sm:h-16 border border-[#538d4e]/30 bg-[#538d4e]/10 flex items-center justify-center text-[#538d4e] font-mono font-black text-2xl sm:text-3xl rounded-2xl shadow-[0_0_20px_rgba(83,141,78,0.15)] ring-1 ring-white/5"
                          >
                            {digit}
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-6 sm:gap-8">
                      <div className="bg-white/5 p-4 sm:p-6 rounded-3xl border border-white/5 backdrop-blur-md">
                        <span className="block text-[#565758] font-mono text-[10px] uppercase mb-2 tracking-widest">
                          Operative Tries
                        </span>
                        <span className="text-3xl sm:text-4xl font-black text-slate-100 font-mono">
                          {me?.progress.attempts || 0}
                        </span>
                      </div>
                      <div className="bg-white/5 p-4 sm:p-6 rounded-3xl border border-white/5 backdrop-blur-md">
                        <span className="block text-[#565758] font-mono text-[10px] uppercase mb-2 tracking-widest">
                          Hostile Tries
                        </span>
                        <span className="text-3xl sm:text-4xl font-black text-slate-100 font-mono">
                          {Object.values(roomData.players).find(
                            (p) => p.player_id !== playerId,
                          )?.progress.attempts || 0}
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-4">
                      <button
                        onClick={() =>
                          emitEvent("request_replay", { room_id: roomId })
                        }
                        disabled={roomData.replay_requests.includes(
                          playerId || "",
                        )}
                        className={`py-8 border rounded-2xl font-mono text-[10px] sm:text-xs font-bold uppercase tracking-[0.2em] transition-all active:scale-[0.98] shadow-[0_0_20px_rgba(83,141,78,0.1)] group ${
                          roomData.replay_requests.includes(playerId || "")
                            ? "bg-[#538d4e]/5 border-[#538d4e]/10 text-[#538d4e]/40 cursor-wait"
                            : "bg-[#538d4e]/10 hover:bg-[#538d4e]/20 border-[#538d4e]/30 text-[#538d4e]"
                        }`}
                      >
                        <span className="group-hover:tracking-[0.3em] transition-all duration-300">
                          {roomData.replay_requests.includes(playerId || "")
                            ? "WAITING_FOR_OPPONENT"
                            : roomData.replay_requests.length > 0
                              ? "ACCEPT_REMATCH"
                              : "REQUEST_REMATCH"}
                        </span>
                        {roomData.replay_requests.includes(playerId || "") && (
                          <span className="block text-[8px] opacity-40 mt-1 font-normal tracking-normal animate-pulse">
                            [UPLINK_PENDING]
                          </span>
                        )}
                      </button>
                      <button
                        onClick={() => router.push("/play")}
                        className="py-8 bg-white/5 hover:bg-white/10 border border-white/10 rounded-2xl font-mono text-[10px] sm:text-xs font-bold uppercase tracking-[0.2em] transition-all active:scale-[0.98] text-slate-300 group"
                      >
                        <span className="group-hover:tracking-[0.3em] transition-all duration-300">
                          Return_To_Base
                        </span>
                      </button>
                    </div>
                    <p className="font-mono text-[8px] uppercase tracking-widest text-[#565758]">
                      REMATCH_REUSES_THIS_ROOM_CONFIGURATION // NEW_ROOM_TO_CHANGE_MODE
                    </p>
                  </div>
                );
              })()}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <ChatPanel
        player_id={playerId}
        username={user?.username || username}
        onSendMessage={sendMessage}
        onSendEmoji={sendEmoji}
      />
    </main>
  );
}

// --- Components ---

function getSessionToken() {
  let token = sessionStorage.getItem("codebreaker_session_token");
  if (!token) {
    token = crypto.randomUUID();
    sessionStorage.setItem("codebreaker_session_token", token);
  }
  return token;
}

interface UserSetupProps {
  username: string;
  setUsername: (val: string) => void;
  avatarSeed: string;
  setAvatarSeed: (val: string) => void;
  onComplete: () => void;
  error: string;
  getAvatarUrl: (seed: string) => string;
  disabled: boolean;
}

function UserSetup({
  username,
  setUsername,
  avatarSeed,
  setAvatarSeed,
  onComplete,
  error,
  getAvatarUrl,
  disabled,
}: UserSetupProps) {
  const currentSeed = avatarSeed || username || "default";
  const refreshAvatar = () =>
    setAvatarSeed(Math.random().toString(36).substring(7));

  return (
    <div className="space-y-8">
      <div className="text-center space-y-2">
        <h1 className="text-3xl font-bold tracking-widest font-serif">
          OPERATIVE_SETUP
        </h1>
        <p className="text-[#538d4e] font-mono text-[10px] uppercase tracking-widest">
          Identify yourself to the network
        </p>
      </div>

      <div className="space-y-6 bg-white/5 border border-white/10 p-6 rounded-2xl backdrop-blur-sm shadow-2xl">
        <div className="flex flex-col items-center gap-4">
          <div className="relative group">
            <div className="w-24 h-24 rounded-2xl border-2 border-[#3a3a3c] bg-[#0a0a0b] overflow-hidden flex items-center justify-center shadow-[0_0_15px_rgba(255,255,255,0.05)] transition-all group-hover:border-[#538d4e]/50">
              {username || avatarSeed ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={getAvatarUrl(currentSeed)}
                  alt="Avatar"
                  className="w-full h-full"
                />
              ) : (
                <div className="text-[#3a3a3c] scale-150">?</div>
              )}
            </div>
            <button
              onClick={refreshAvatar}
              className="absolute -bottom-2 -right-2 p-1.5 bg-[#1c1c1e] border border-[#3a3a3c] rounded-lg text-[#565758] hover:text-[#538d4e] transition-all shadow-xl"
            >
              <svg
                className="w-3 h-3"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
                />
              </svg>
            </button>
          </div>
        </div>

        <div className="space-y-2">
          <label className="text-[#565758] font-mono text-[9px] uppercase tracking-widest opacity-70 ml-1">
            Codename
          </label>
          <p className="-mt-1 ml-1 text-[8px] font-mono uppercase tracking-wider text-[#687468]">Your current callsign is suggested. Edit it or continue.</p>
          <input
            type="text"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="GHOST_STALKER..."
            className="w-full bg-black/40 border border-[#3a3a3c] rounded-lg px-4 py-3 font-mono text-sm focus:border-[#538d4e] outline-none transition-all placeholder:opacity-30"
            maxLength={24}
          />
          {error && (
            <p className="text-[#cf6679] font-mono text-[9px] uppercase animate-pulse">
              {error}
            </p>
          )}
        </div>

        <button
          onClick={onComplete}
          disabled={disabled}
          className="w-full py-4 bg-[#538d4e] hover:bg-[#58a352] text-black text-lg font-bold rounded-xl transition-all active:scale-[0.98]"
        >
          INITIALIZE_LINK
        </button>
      </div>
    </div>
  );
}

interface LobbyProps {
  roomData: RoomData | null;
  isReady: boolean;
  toggleReady: () => void;
  roomId: string;
  copyLink: () => void;
  copied: boolean;
  myPlayerId: string | null;
  inviteControl: ReactNode;
}

function Lobby({
  roomData,
  isReady,
  toggleReady,
  roomId,
  copyLink,
  copied,
  myPlayerId,
  inviteControl,
}: LobbyProps) {
  const players = roomData?.players ? Object.values(roomData.players) : [];

  return (
    <div className="space-y-8">
      <div className="text-center space-y-2">
        <h1 className="text-3xl font-bold tracking-widest font-serif uppercase">
          Uplink_Lobby
        </h1>
        <p className="text-[#538d4e] font-mono text-[10px] uppercase tracking-widest flex items-center justify-center gap-2">
          <span className="w-1.5 h-1.5 rounded-full bg-[#538d4e] animate-ping" />
          Waiting for players ({players.length}/2)
        </p>
      </div>

      <div className="grid grid-cols-2 gap-4">
        {[0, 1].map((idx) => {
          const player = players[idx];
          return (
            <motion.div
              initial={{ opacity: 0, scale: 0.92 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.2 }}
              key={player?.player_id ?? `empty-${idx}`}
                    className={`relative aspect-square border-2 rounded-2xl flex flex-col items-center justify-center p-4 transition-all gap-3 ${player ? player.connected ? "border-[#538d4e] bg-[#538d4e]/5" : "border-red-500/50 bg-red-500/5 grayscale" : "border-[#3a3a3c] border-dashed opacity-50"}`}
            >
              {player ? (
                <>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={player.avatar}
                    alt={player.username}
                    className="w-16 h-16 rounded-xl shadow-lg"
                  />
                  <span className="font-mono text-[10px] font-bold text-center truncate w-full">
                    {player.player_id === myPlayerId ? "YOU" : player.username}
                  </span>
                  <div
                    className={`px-2 py-0.5 rounded text-[8px] font-mono uppercase tracking-tighter ${!player.connected ? "bg-red-500/20 text-red-300" : player.connection_status === "reconnected" ? "bg-blue-400 text-black font-bold" : player.is_ready ? "bg-[#538d4e] text-black font-bold" : "bg-white/10 text-slate-400"}`}
                  >
                    {!player.connected ? "DISCONNECTED" : player.connection_status === "reconnected" ? "RECONNECTED" : player.is_ready ? "READY" : "CONNECTED"}
                  </div>
                </>
              ) : (
                <div className="text-[#3a3a3c] animate-pulse">
                  <svg
                    className="w-8 h-8"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={1}
                      d="M12 4v16m8-8H4"
                    />
                  </svg>
                </div>
              )}
            </motion.div>
          );
        })}
      </div>

      <div className="space-y-4">
        <button
          onClick={toggleReady}
          disabled={players.length < 2 || players.some(p => !p.connected)}
          className={`w-full py-4 text-lg font-bold rounded-xl transition-all active:scale-[0.98] ${isReady ? "bg-white/10 text-white" : "bg-[#538d4e] text-black disabled:opacity-30"}`}
        >
          {isReady ? "CANCEL_READY" : "READY_TO_DEPLOY"}
        </button>

        <div className="p-3 bg-white/5 border border-white/10 rounded-lg text-center space-y-3 relative">
          <div className="space-y-1">
            <span className="text-[#565758] font-mono text-[8px] uppercase tracking-widest block opacity-70">
              Uplink_Target
            </span>
            <code className="text-[#538d4e] font-mono text-xs">{roomId}</code>
          </div>
          <div className={inviteControl ? "grid grid-cols-2 gap-2" : undefined}>
            <button
              onClick={copyLink}
              className={`${inviteControl ? "min-h-11" : ""} w-full py-2 px-4 rounded-md font-mono text-[10px] uppercase transition-all flex items-center justify-center gap-2 border ${copied ? "bg-[#538d4e]/20 border-[#538d4e] text-[#538d4e]" : "bg-white/5 border-white/10 text-slate-400 hover:bg-white/10"}`}
            >
              {copied ? "LINK_COPIED" : inviteControl ? "Copy Link" : "COPY_INVITATION_LINK"}
            </button>
            {inviteControl}
          </div>
        </div>
      </div>
    </div>
  );
}

interface GameViewProps {
  roomData: RoomData;
  mySid: string;
  onSubmitGuess: (guess: string) => void;
  onExit: () => void;
  onShowHelp: () => void;
  hintsRevealed: Hint[];
  onHint: () => void;
  toggleChat: () => void;
  unreadCount: number;
  isSubmitting: boolean;
  inputBlocked: boolean;
}

function GameView({
  roomData,
  mySid,
  onSubmitGuess,
  onExit,
  onShowHelp,
  hintsRevealed,
  onHint,
  toggleChat,
  unreadCount,
  isSubmitting,
  inputBlocked,
}: GameViewProps) {
  const [currentGuess, setCurrentGuess] = useState("");
  const me = roomData.players[mySid];
  const opponent = Object.values(roomData.players).find(
    (p) => p.player_id !== mySid,
  );
  const targetLength = roomData.config.level || 4;
  const isGameOver = roomData.status === "finished";

  // Local state for struck keys in multiplayer
  const [struckKeys, setStruckKeys] = useState<string[]>([]);
  const toggleStruckKey = (key: string) => {
    setStruckKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
    );
  };

  const handleKeyPress = (num: string) => {
    if (isGameOver || isSubmitting || inputBlocked) return;
    if (currentGuess.length < targetLength) {
      setCurrentGuess((prev) => prev + num);
    }
  };

  const handleBackspace = () => {
    if (isGameOver || isSubmitting || inputBlocked) return;
    setCurrentGuess((prev) => prev.slice(0, -1));
  };

  const handleSubmit = () => {
    if (!isGameOver && !isSubmitting && !inputBlocked && currentGuess.length === targetLength) {
      onSubmitGuess(currentGuess);
    }
  };

  const attempts = me?.progress.attempts;
  const [inputAttempt, setInputAttempt] = useState(attempts);
  if (inputAttempt !== attempts) {
    setInputAttempt(attempts);
    setCurrentGuess("");
  }

  return (
    <div className="flex flex-col h-full w-full gap-2 max-h-screen overflow-hidden">
      {/* Top Utility Navbar (Optimized for Mobile, Hidden on Desktop where Buttons are below Heading) */}
      <div className="w-full bg-black/40 backdrop-blur-md border-b border-[#3a3a3c] shrink-0 z-20 sm:hidden">
        <div className="max-w-4xl mx-auto px-1 min-h-14 flex items-center justify-center">
          <div className="flex flex-wrap justify-center items-center gap-1 py-1">
            {(() => {
              const maxHints = Math.floor(targetLength / 2);
              const hintsUsed = me?.progress.hints_used || 0;
              const isLimitReached = hintsUsed >= maxHints;
              return (
                <button
                  onClick={(e) => {
                    e.currentTarget.blur();
                    onHint();
                  }}
                  disabled={isLimitReached}
                  className={`px-3 py-1.5 font-mono text-[10px] border rounded transition-all uppercase tracking-tighter ${isLimitReached ? "opacity-30 border-white/10 text-white/30" : "text-[#538d4e] border-[#538d4e]/30 bg-[#538d4e]/5 hover:bg-[#538d4e]/20"}`}
                >
                  {isLimitReached
                    ? "[HINT_LIMIT_REACHED]"
                    : `[GET_HINT] (${hintsUsed}/${maxHints})`}
                </button>
              );
            })()}
            <button
              onClick={(e) => {
                e.currentTarget.blur();
                onShowHelp();
              }}
              className="px-3 py-1.5 font-mono text-[10px] text-blue-400 border border-blue-400/30 bg-blue-400/5 hover:bg-blue-400/20 rounded transition-all tracking-tighter"
            >
              [FIELD_MANUAL]
            </button>
            <button
              onClick={(e) => {
                e.currentTarget.blur();
                onExit();
              }}
              className="px-4 py-1.5 font-mono text-[10px] text-black bg-[#cf6679] hover:bg-[#cf6679]/90 rounded transition-all uppercase font-bold tracking-tighter shadow-[0_0_15px_rgba(207,102,121,0.2)]"
            >
              SURRENDER
            </button>
            <button
              onClick={(e) => {
                e.currentTarget.blur();
                toggleChat();
              }}
              className="relative px-3 py-1.5 font-mono text-[10px] text-yellow-500 border border-yellow-500/30 bg-yellow-500/5 hover:bg-yellow-500/20 rounded transition-all uppercase font-bold tracking-tighter shadow-[0_0_15px_rgba(234,179,8,0.1)] flex items-center gap-1"
            >
              CHAT
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 w-3.5 h-3.5 bg-red-500 text-white text-[7px] flex items-center justify-center rounded-full">
                  {unreadCount}
                </span>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Header Player Cards */}
      <div className="grid grid-cols-2 gap-4 shrink-0 px-2 pt-2">
        {[me, opponent].map((p, idx) => {
          if (!p)
            return (
              <div
                key={idx}
                className="h-24 bg-white/5 rounded-2xl border border-dashed border-[#3a3a3c] animate-pulse"
              />
            );

          const isMe = p.player_id === mySid;
          const bulls = p.progress.bulls;

          // Glow intensity/color based on proximity (bulls)
          let glowClass = "";
          if (isMe) {
            glowClass =
              "shadow-[0_0_25px_rgba(200,182,83,0.3)] border-[#c8b653]/30";
          } else {
            if (bulls >= targetLength - 1)
              glowClass =
                "shadow-[0_0_30px_rgba(239,68,68,0.5)] border-red-500/40";
            else if (bulls >= 2)
              glowClass =
                "shadow-[0_0_20px_rgba(168,85,247,0.3)] border-purple-500/30";
            else if (bulls >= 1)
              glowClass =
                "shadow-[0_0_15px_rgba(59,130,246,0.3)] border-blue-500/20";
          }

          return (
            <motion.div
              key={p.player_id}
              layout
              className={`relative p-4 rounded-2xl border-2 transition-all duration-500 bg-[#121213] ${glowClass} ${!p.connected ? "border-red-500/60 opacity-70 grayscale" : ""}`}
            >
              <div className="flex items-center gap-3 mb-3">
                <div className="relative">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={p.avatar} alt="" className="w-10 h-10 rounded-xl" />
                  {isMe && (
                    <div className="absolute -top-1 -right-1 w-3 h-3 bg-[#538d4e] rounded-full border-2 border-[#121213] animate-pulse" />
                  )}
                </div>
                <div className="overflow-hidden">
                  <p
                    className={`font-mono text-[10px] font-bold truncate ${isMe ? "text-[#c8b653]" : "text-slate-100"}`}
                  >
                    {p.username}
                  </p>
                  <p className="text-[#565758] font-mono text-[8px] uppercase tracking-widest">
                    {!p.connected ? "DISCONNECTED" : p.connection_status === "reconnected" ? "RECONNECTED" : p.player_id === mySid ? "LOCAL_OPERATIVE" : "REMOTE_ENTITY"}
                  </p>
                </div>
              </div>

              <div className="flex justify-between items-center">
                <div className="flex flex-col gap-1">
                  <span className="text-[9px] font-mono text-[#565758] uppercase">
                    Signal_State
                  </span>
                  <FeedbackDots
                    feedback={p.progress.last_feedback || []}
                    codeLength={targetLength}
                  />
                </div>
                <div className="text-right flex flex-col gap-1">
                  <div>
                    <p className="text-[10px] font-mono text-[#565758] uppercase">
                      Tries
                    </p>
                    <p className="text-slate-200 font-mono text-sm font-black tracking-tighter leading-none">
                      {p.progress.attempts.toString().padStart(2, "0")}
                    </p>
                  </div>
                  <div className="mt-1">
                    <p className="text-[9px] font-mono text-[#565758] uppercase">
                      XRP
                    </p>
                    <p className="text-[#c8b653] font-mono text-[11px] font-black leading-none">
                      {p.points || 0}
                    </p>
                  </div>
                </div>
              </div>
            </motion.div>
          );
        })}
      </div>

      {/* Main Game Area */}
      <div className="flex-1 flex flex-col min-h-0 relative px-2">
        <div className="flex flex-col h-full">
          <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar py-4 px-2">
            <Board
              guesses={me?.progress.guesses || []}
              currentGuess={currentGuess}
              codeLength={targetLength}
              status={roomData.status}
              hintsRevealed={hintsRevealed}
            />
          </div>

          <div className="mt-auto px-4 pb-4 flex flex-col items-center shrink-0">
            <Keyboard
              onAddDigit={handleKeyPress}
              onRemoveDigit={handleBackspace}
              onSubmitGuess={handleSubmit}
              currentGuess={currentGuess}
              codeLength={targetLength}
              status={roomData.status}
              isLoading={isSubmitting}
              timerActionBlocked={inputBlocked}
              struckKeys={struckKeys}
              onToggleStruckKey={toggleStruckKey}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

function BinaryBackground() {
  const [particles, setParticles] = useState<
    { value: number; duration: number; delay: number }[]
  >([]);
  useEffect(() => {
    const p = Array.from({ length: 80 }).map(() => ({
      value: Math.round(Math.random()),
      duration: Math.random() * 3 + 2,
      delay: Math.random() * 5,
    }));
    requestAnimationFrame(() => setParticles(p));
  }, []);

  return (
    <div aria-hidden="true" className="absolute inset-0 opacity-[0.03] pointer-events-none font-mono text-[10px] flex flex-wrap gap-4 leading-none">
      {particles.map((p, i) => (
        <span
          key={i}
          style={{ animationDuration: `${p.duration}s`, animationDelay: `${p.delay}s` }}
          className="binary-particle text-[#565758]"
        >
          {p.value}
        </span>
      ))}
    </div>
  );
}
