import { useEffect, useRef, useState } from "react";
import socket from "../socket.js";
import { getUserId } from "../lib/format.js";

const EMPTY_PRESENCE = { online: 0, inRooms: 0, rooms: 0, updatedAt: 0, ready: false };
const HEARTBEAT_MS = 20 * 1000;

/**
 * Site-wide "who is online" counts from the server.
 * Connects the shared socket if needed and keeps it subscribed to `presence:updated`.
 */
export function useGlobalPresence() {
  const [presence, setPresence] = useState(EMPTY_PRESENCE);

  useEffect(() => {
    let alive = true;

    const onUpdate = (payload) => {
      if (!alive || !payload) return;
      setPresence({ ...payload, ready: true });
    };

    const hello = () => {
      socket.emit("presence:hello", { userId: getUserId() }, (res) => {
        if (alive && res?.ok && res.data) setPresence({ ...res.data, ready: true });
      });
    };

    socket.on("presence:updated", onUpdate);
    if (socket.connected) hello();
    else {
      socket.connect();
      socket.once("connect", hello);
    }

    return () => {
      alive = false;
      socket.off("presence:updated", onUpdate);
      socket.off("connect", hello);
    };
  }, []);

  return presence;
}

/**
 * True when the tab is hidden or there has been no pointer, key or scroll activity
 * for `timeoutMs`. Used to report "away" status in the who's-online roster.
 */
export function useIdleFlag(timeoutMs = 4 * 60 * 1000) {
  const [idle, setIdle] = useState(false);
  const timerRef = useRef(null);

  useEffect(() => {
    let last = 0;

    const set = (value) => setIdle((prev) => (prev === value ? prev : value));

    const arm = () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => set(true), timeoutMs);
    };

    const onActivity = () => {
      const now = Date.now();
      if (now - last < 1000) return;
      last = now;
      set(false);
      arm();
    };

    const onVisibility = () => {
      if (document.hidden) set(true);
      else onActivity();
    };

    if (document.hidden) set(true);
    else arm();

    window.addEventListener("pointerdown", onActivity, { passive: true });
    window.addEventListener("keydown", onActivity);
    window.addEventListener("scroll", onActivity, { passive: true });
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      window.removeEventListener("pointerdown", onActivity);
      window.removeEventListener("keydown", onActivity);
      window.removeEventListener("scroll", onActivity);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [timeoutMs]);

  return idle;
}

/**
 * Keeps the server's presence record fresh and reports when this tab goes away
 * (hidden tab or no activity for a few minutes). Mount once per page.
 */
export function usePresenceHeartbeat() {
  const idle = useIdleFlag();

  useEffect(() => {
    const beat = () => {
      if (socket.connected) socket.emit("presence:heartbeat", { idle });
    };

    beat();
    const onConnect = () => beat();
    socket.on("connect", onConnect);
    const timer = setInterval(beat, HEARTBEAT_MS);

    return () => {
      clearInterval(timer);
      socket.off("connect", onConnect);
    };
  }, [idle]);

  return idle;
}
