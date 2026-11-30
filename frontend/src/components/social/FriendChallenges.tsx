"use client";

import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";

export default function FriendChallenges({ roomId, initialFriend, locked }: {
  roomId: string; initialFriend: string | null; locked: boolean;
}) {
  const friends = useQuery({ queryKey: ["invite-friends", roomId], queryFn: api.getFriends });
  const cooldowns = useQuery({ queryKey: ["invite-cooldowns", roomId], queryFn: api.challengeCooldowns, refetchInterval: 5000 });
  const [now, setNow] = useState(Date.now);
  const [error, setError] = useState("");
  const [sending, setSending] = useState("");
  const attempted = useRef(false);
  const refresh = cooldowns.refetch;

  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    const changed = () => { void refresh(); };
    window.addEventListener("codebreaker-social-changed", changed);
    return () => {
      clearInterval(tick);
      window.removeEventListener("codebreaker-social-changed", changed);
    };
  }, [refresh]);

  async function send(peer: string) {
    setSending(peer);
    setError("");
    try {
      await api.challengeFriend(peer, roomId);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      await refresh();
      setNow(Date.now());
      setSending("");
    }
  }

  useEffect(() => {
    if (!initialFriend || locked || attempted.current) return;
    attempted.current = true;
    const url = new URL(window.location.href);
    url.searchParams.delete("friend");
    window.history.replaceState(null, "", url);
    void send(initialFriend);
    // The profile/friends shortcut sends once when the host enters this lobby.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialFriend, locked, roomId]);

  const accepted = friends.data?.filter(friend => friend.status === "accepted");
  if (!accepted?.length && !error && !friends.error) return null;
  return <section className="mt-5 space-y-2 font-mono text-xs" aria-label="Friend challenges">
    <h2>Invite a friend</h2>
    {accepted?.map(friend => {
      const expiry = cooldowns.data?.[friend.user_id];
      const seconds = expiry ? Math.max(0, Math.ceil((Date.parse(expiry) - now) / 1000)) : 0;
      return <button key={friend.user_id} type="button" disabled={locked || !!sending || seconds > 0 || !cooldowns.data}
        onClick={() => void send(friend.user_id)} className="flex w-full justify-between rounded border border-white/20 p-3 disabled:opacity-50">
        <span>{friend.username}#{friend.discriminator}</span>
        <span>{locked ? "Room full" : seconds ? `Invite in ${seconds}s` : sending === friend.user_id ? "Sending…" : "Challenge"}</span>
      </button>;
    })}
    {(error || friends.error || cooldowns.error) && <p role="alert">{error || friends.error?.message || cooldowns.error?.message}</p>}
  </section>;
}
