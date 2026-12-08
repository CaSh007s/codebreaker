"use client";

import { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";

const BOOT_LOGS = [
  "INITIATING TACTICAL HANDSHAKE",
  "CONNECTING TO RENDER CLOUD",
  "WAITING FOR BACKEND TO INITIALIZE",
  "ESTABLISHING ENCRYPTED TUNNEL",
  "SYNCHRONIZING NEURAL BUFFERS",
  "AUDITING CRYPTO_CORES",
  "VERIFYING UPLINK AUTHENTICITY",
  "CALIBRATING SIGNAL NOISE",
  "DEPLOYING FIELD AGENTS",
  "SECURING SIGNAL STRENGTH",
  "MAPPING GEOSPATIAL COORDINATES",
];

export default function LoadingOverlay({ onContinueOffline }: { onContinueOffline?: () => void }) {
  const [logCount, setLogCount] = useState(0);
  useEffect(() => {
    const interval = setInterval(() => {
      setLogCount(count => Math.min(count + 1, BOOT_LOGS.length));
    }, 1200);
    return () => clearInterval(interval);
  }, []);
  const logs = BOOT_LOGS.slice(Math.max(0, logCount - 5), logCount);

  return (
      <div
        role="status"
        aria-label="Starting Codebreaker"
        className="fixed inset-0 z-9999 bg-[#0a0a0b] flex flex-col items-center overflow-x-hidden overflow-y-auto px-4 py-6"
      >
        {/* Background Grid */}
        <div className="absolute inset-0 opacity-[0.03] pointer-events-none bg-[radial-gradient(#538d4e_1px,transparent_1px)] bg-size-[24px_24px]" />
        
        {/* Viewport Corners */}
        <div className="absolute top-8 left-8 w-12 h-12 border-t-2 border-l-2 border-[#538d4e]/20" />
        <div className="absolute top-8 right-8 w-12 h-12 border-t-2 border-r-2 border-[#538d4e]/20" />
        <div className="absolute bottom-8 left-8 w-12 h-12 border-b-2 border-l-2 border-[#538d4e]/20" />
        <div className="absolute bottom-8 right-8 w-12 h-12 border-b-2 border-r-2 border-[#538d4e]/20" />

        <div className="relative my-auto flex w-full max-w-md shrink-0 flex-col items-center gap-4">
            {/* Central UI */}
            <div className="relative flex h-80 w-80 items-center justify-center scale-90 sm:scale-100">
                {/* Pulsing Glow */}
                <motion.div
                    animate={{
                        opacity: [0.1, 0.2, 0.1],
                        scale: [1, 1.2, 1]
                    }}
                    transition={{ duration: 4, repeat: Infinity }}
                    className="absolute inset-0 bg-[#538d4e] rounded-full blur-[80px]"
                />

                {/* Rotating Rings */}
                {[0, 1, 2].map((i) => (
                    <motion.div
                        key={i}
                        animate={{ rotate: i % 2 === 0 ? 360 : -360 }}
                        transition={{
                            duration: 8 + i * 4,
                            repeat: Infinity,
                            ease: "linear"
                        }}
                        className={`absolute rounded-full border border-[#538d4e]/${10 + i * 10}`}
                        style={{
                            inset: `${i * 24}px`,
                            borderStyle: i === 1 ? 'dashed' : 'solid'
                        }}
                    />
                ))}

                {/* Scanning Radar Bar */}
                <motion.div
                    animate={{ rotate: 360 }}
                    transition={{ duration: 3, repeat: Infinity, ease: "linear" }}
                    className="absolute inset-0 bg-linear-to-t from-transparent via-[#538d4e]/5 to-transparent rounded-full"
                />

                {/* Center Core */}
                <div className="relative flex flex-col items-center">
                    <motion.div
                        animate={{
                            opacity: [0.4, 1, 0.4],
                            scale: [0.98, 1.02, 0.98]
                        }}
                        transition={{ duration: 2, repeat: Infinity }}
                        className="flex flex-col items-center"
                    >
                        <span className="text-[#538d4e] font-mono text-4xl font-black -tracking-widest drop-shadow-[0_0_15px_rgba(83,141,78,0.5)]">
                            CODEBREAKER
                        </span>

                        <div className="flex items-center gap-2 mt-2">
                            <div className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse" />
                            <span className="text-[10px] font-mono text-white/40 tracking-[0.4em] uppercase font-bold">
                                HANDSHAKE_PENDING
                            </span>
                        </div>

                        {/* Integrated Progress Bar */}
                        <div className="w-48 h-0.5 bg-[#538d4e]/10 rounded-full mt-6 overflow-hidden">
                            <motion.div
                                initial={{ width: "0%" }}
                                animate={{ width: "70%" }}
                                transition={{
                                    duration: 20,
                                    ease: "linear"
                                }}
                                className="h-full bg-[#538d4e] shadow-[0_0_15px_#538d4e]"
                            />
                        </div>
                    </motion.div>
                </div>
            </div>

            {/* Tactical Console Logs */}
            <div className="min-h-24 w-full">
                <div className="space-y-1.5">
                    <AnimatePresence initial={false}>
                        {logs.map((log, i) => (
                            <motion.div
                                key={log + i}
                                initial={{ opacity: 0, y: 10 }}
                                animate={{ opacity: 1, y: 0 }}
                                className="font-mono text-[9px] sm:text-[10px] text-[#538d4e]/60 flex items-start gap-2"
                            >
                                <span className="shrink-0 opacity-50">[{new Date().toLocaleTimeString([], { hour12: false })}]</span>
                                <span className="truncate">&gt;&gt; [SYSTEM]: {log}</span>
                            </motion.div>
                        ))}
                    </AnimatePresence>
                </div>
            </div>

            <div className="flex min-h-11 justify-center">
                {onContinueOffline && (
                    <button
                        type="button"
                        onClick={onContinueOffline}
                        className="min-h-11 self-center rounded-lg border border-[#538d4e]/50 bg-[#538d4e]/10 px-5 font-mono text-xs font-bold uppercase tracking-widest text-[#82b77d] transition-colors hover:border-[#538d4e] hover:bg-[#538d4e]/20 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#82b77d]"
                    >
                        Continue offline
                    </button>
                )}
            </div>
        </div>

        {/* Vertical HUD markings */}
        <div className="absolute inset-y-0 left-8 hidden sm:flex flex-col justify-between py-12 opacity-20 pointer-events-none">
             {[...Array(10)].map((_, i) => (
                 <div key={i} className="w-4 h-px bg-[#538d4e]" />
             ))}
        </div>
        <div className="absolute inset-y-0 right-8 hidden sm:flex flex-col justify-between py-12 opacity-20 pointer-events-none">
             {[...Array(10)].map((_, i) => (
                 <div key={i} className="w-1 h-1 bg-[#538d4e] rounded-full" />
             ))}
        </div>
      </div>
  );
}
