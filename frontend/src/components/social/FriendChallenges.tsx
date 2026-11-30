"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Search, X } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, formatFriendIdentity, type FriendRecord } from "@/lib/api";

type Cooldowns = Record<string, string>;

export default function FriendChallenges({ roomId, initialFriend, locked }: {
  roomId: string; initialFriend: string | null; locked: boolean;
}) {
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const [sending, setSending] = useState<ReadonlySet<string>>(new Set());
  const inFlight = useRef(new Set<string>());
  const attempted = useRef(false);
  const friends = useQuery({ queryKey: ["invite-friends", roomId], queryFn: api.getFriends, enabled: open });
  const cooldowns = useQuery({
    queryKey: ["invite-cooldowns", roomId], queryFn: api.challengeCooldowns,
    enabled: open, refetchInterval: open ? 5000 : false,
  });
  const refresh = cooldowns.refetch;

  useEffect(() => {
    if (!open) return;
    const changed = () => { void refresh(); };
    window.addEventListener("codebreaker-social-changed", changed);
    return () => window.removeEventListener("codebreaker-social-changed", changed);
  }, [open, refresh]);

  const send = useCallback(async (peer: string) => {
    if (locked || inFlight.current.has(peer)) return;
    inFlight.current.add(peer);
    setSending(new Set(inFlight.current));
    setError("");
    try {
      const { expires_at } = await api.challengeFriend(peer, roomId);
      const key = ["invite-cooldowns", roomId];
      await client.cancelQueries({ queryKey: key });
      client.setQueryData<Cooldowns>(key, previous => previous && ({ ...previous, [peer]: expires_at }));
    } catch (failure) {
      setError((failure as Error).message);
      await refresh();
    } finally {
      inFlight.current.delete(peer);
      setSending(new Set(inFlight.current));
    }
  }, [client, locked, refresh, roomId]);

  useEffect(() => {
    if (!initialFriend || locked || attempted.current) return;
    attempted.current = true;
    const url = new URL(window.location.href);
    url.searchParams.delete("friend");
    window.history.replaceState(null, "", url);
    void send(initialFriend);
  }, [initialFriend, locked, send]);

  // Reset the dialog on a capacity change so freeing a seat never reopens it.
  if (locked && open) setOpen(false);

  return <>
    <button type="button" disabled={locked} aria-haspopup="dialog" aria-expanded={open && !locked}
      onClick={() => { setError(""); setOpen(true); }}
      className="min-h-11 rounded-md border border-[#538d4e]/50 bg-[#538d4e]/10 px-2 font-mono text-[10px] font-bold uppercase text-[#9bdb68] transition-colors enabled:hover:bg-[#538d4e]/20 disabled:cursor-not-allowed disabled:opacity-40">
      Invite Friend
    </button>
    {!open && error && <p role="alert" className="col-span-2 text-xs text-red-300">{error}</p>}
    {!locked && <AnimatePresence>
      {open && <InviteDialog friends={friends.data} cooldowns={cooldowns.data} sending={sending}
        error={error || friends.error?.message || cooldowns.error?.message}
        send={send} onClose={() => setOpen(false)} />}
    </AnimatePresence>}
  </>;
}

function InviteDialog({ friends, cooldowns, sending, error, send, onClose }: {
  friends?: FriendRecord[]; cooldowns?: Cooldowns; sending: ReadonlySet<string>; error?: string;
  send: (peer: string) => void; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  useEffect(() => {
    const nextExpiry = Math.min(...Object.values(cooldowns || {}).map(Date.parse).filter(expiry => expiry > now));
    if (!Number.isFinite(nextExpiry)) return;
    const timer = window.setTimeout(() => setNow(Date.now()), Math.max(0, nextExpiry - Date.now()));
    return () => clearTimeout(timer);
  }, [cooldowns, now]);

  const accepted = friends?.filter(friend => friend.status === "accepted");
  const needle = query.trim().toLowerCase();
  const matches = accepted?.filter(friend => formatFriendIdentity(friend).toLowerCase().includes(needle));

  return <motion.dialog ref={dialog} aria-labelledby="invite-friend-title"
    initial={{ opacity: 0, scale: 0.95, y: 20 }} animate={{ opacity: 1, scale: 1, y: 0 }}
    exit={{ opacity: 0, scale: 0.95, y: 12 }} transition={{ duration: 0.16 }}
    onCancel={event => { event.preventDefault(); onClose(); }}
    onClick={event => {
      if (event.target !== event.currentTarget) return;
      const rect = event.currentTarget.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose();
    }}
    className="fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-md overflow-hidden rounded-2xl border border-[#3a3a3c] border-t-[#565758]/50 bg-[#0f0f10] p-0 text-left text-slate-100 shadow-[0_0_60px_rgba(0,0,0,1)] backdrop:bg-black/90 backdrop:backdrop-blur-xl">
    <div className="flex max-h-[85dvh] flex-col">
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-[#3a3a3c] bg-white/2 px-5 py-3">
        <h2 id="invite-friend-title" className="font-serif text-xl font-bold uppercase tracking-tighter">Invite Friend</h2>
        <button type="button" aria-label="Close invite dialog" onClick={onClose}
          className="grid size-11 place-items-center rounded border border-white/10 bg-white/5 text-slate-400 transition-colors hover:text-white"><X size={18} /></button>
      </header>
      <div className="shrink-0 px-5 py-3">
        <label className="flex min-h-11 items-center gap-3 rounded-lg border border-white/10 bg-black/30 px-3 text-slate-400 focus-within:border-[#538d4e]">
          <Search size={16} aria-hidden="true" />
          <input type="search" aria-label="Search friends" value={query} onChange={event => setQuery(event.target.value)}
            placeholder="Search friends" className="min-h-11 min-w-0 flex-1 bg-transparent font-mono text-base text-slate-100 outline-none sm:text-sm" />
        </label>
      </div>
      <div className="min-h-0 overflow-y-auto overscroll-contain px-5 pb-4 font-mono text-xs">
        {error && <p role="alert" className="py-2 text-red-300">{error}</p>}
        {!friends && !error && <p role="status" className="py-4 text-slate-400">Loading friends…</p>}
        {matches?.length === 0 && <p className="py-4 text-slate-400">{accepted?.length ? "No friends match your search." : "No friends to invite yet."}</p>}
        {matches?.map(friend => {
          const invited = Date.parse(cooldowns?.[friend.user_id] || "") > now;
          const busy = sending.has(friend.user_id);
          const presence = friend.is_online === true ? "Online" : friend.is_online === false ? "Offline" : "Status unavailable";
          return <div key={friend.user_id} className="flex min-h-14 items-center justify-between gap-3 border-t border-white/10 py-2">
            <div className="min-w-0">
              <p className="truncate font-bold">{friend.username}<span className="font-normal text-slate-400">#{friend.discriminator}</span></p>
              <p className="mt-1 flex items-center gap-2 text-[10px] text-slate-400">
                <span className={`size-2 rounded-full ${friend.is_online ? "bg-[#538d4e]" : "bg-[#565758]"}`} />{presence}
              </p>
            </div>
            <button type="button" disabled={!cooldowns || invited || busy} onClick={() => send(friend.user_id)}
              aria-label={`${invited ? "Invited" : "Invite"} ${formatFriendIdentity(friend)}`}
              className="min-h-11 min-w-20 shrink-0 rounded-md border border-[#538d4e]/40 bg-[#538d4e]/10 px-3 text-[11px] font-bold uppercase text-[#9bdb68] transition-colors enabled:hover:bg-[#538d4e]/20 disabled:border-white/10 disabled:bg-white/5 disabled:text-slate-400">
              {invited ? "Invited" : busy ? "Sending…" : "Invite"}
            </button>
          </div>;
        })}
      </div>
    </div>
  </motion.dialog>;
}
