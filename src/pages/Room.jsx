import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import socket from "../socket.js";
import Player from "../components/Player.jsx";
import Chat from "../components/Chat.jsx";
import MediaPicker from "../components/MediaPicker.jsx";
import { copyText, getUserId } from "../lib/format.js";
import {
  Logo,
  UsersIcon,
  CrownIcon,
  ChatIcon,
  LinkIcon,
  CopyIcon,
  ClockIcon,
  LockIcon,
  LogInIcon,
  FilmIcon,
  AlertCircleIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  Spinner,
  CheckCircleIcon,
  InfoIcon,
  ChevronDownIcon,
} from "../components/Icons.jsx";

function savedName() {
  try {
    return localStorage.getItem("wp-name") || "";
  } catch {
    return "";
  }
}

export default function Room() {
  const { code: rawCode } = useParams();
  const code = (rawCode || "").toUpperCase();
  const location = useLocation();

  const userIdRef = useRef(null);
  if (!userIdRef.current) userIdRef.current = getUserId();

  const initialPassRef = useRef(
    location.state?.password ||
      (() => {
        try {
          return sessionStorage.getItem(`wp-pass-${code}`) || "";
        } catch {
          return "";
        }
      })()
  );

  /* ---------------- join gate state ---------------- */

  const [roomInfo, setRoomInfo] = useState({ loading: true, exists: null });
  const [name, setName] = useState(() => location.state?.name || savedName());
  const [password, setPassword] = useState(initialPassRef.current);
  const [needPassword, setNeedPassword] = useState(false);
  const [phase, setPhase] = useState("form"); // form | joining | joined
  const [errorMsg, setErrorMsg] = useState("");

  /* ---------------- room state ---------------- */

  const [you, setYou] = useState(null);
  const [movie, setMovie] = useState(null);
  const [sync, setSync] = useState(null);
  const [subtitles, setSubtitles] = useState([]);
  const [ttlHours, setTtlHours] = useState(24);
  const [messages, setMessages] = useState([]);
  const [users, setUsers] = useState([]);
  const [hostId, setHostId] = useState(null);
  const [controlMode, setControlMode] = useState("everyone");
  const [reactions, setReactions] = useState([]);
  const [toast, setToast] = useState(null);
  const [chatOpen, setChatOpen] = useState(() => {
    try {
      return window.innerWidth >= 1080;
    } catch {
      return true;
    }
  });
  const [unread, setUnread] = useState(0);
  const [connected, setConnected] = useState(socket.connected);
  const [picker, setPicker] = useState({ open: false, tab: "link" });
  const [maxUploadMb, setMaxUploadMb] = useState(null);

  const joinedRef = useRef(false);
  const credRef = useRef({ name: "", password: "" });
  const chatOpenRef = useRef(chatOpen);
  const toastTimerRef = useRef(null);
  const autoJoinedRef = useRef(false);
  const reactionTimersRef = useRef(new Map());

  chatOpenRef.current = chatOpen;

  useEffect(() => {
    if (chatOpen) setUnread(0);
  }, [chatOpen]);

  const showToast = useCallback((text, type = "info") => {
    if (!text) return;
    setToast({ text, type, id: Date.now() + Math.random() });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 3400);
  }, []);

  /* ---------------- check the room before joining ---------------- */

  useEffect(() => {
    let alive = true;
    setRoomInfo({ loading: true, exists: null });
    fetch(`/api/rooms/${encodeURIComponent(code)}`)
      .then(async (r) => ({ status: r.status, json: await r.json().catch(() => null) }))
      .then(({ status, json }) => {
        if (!alive) return;
        if (json?.ok) {
          setRoomInfo({ loading: false, exists: true, ...json.data });
          if (json.data.hasPassword) setNeedPassword(true);
        } else {
          setRoomInfo({
            loading: false,
            exists: false,
            error:
              json?.error?.message ||
              (status === 404
                ? "Room not found. Check the code, or ask for a fresh invite link — rooms are deleted after 24 hours of inactivity."
                : "Couldn't check this room right now. Please try again."),
          });
        }
      })
      .catch(() => {
        // Server unreachable — still show the form so the socket can report the real error
        if (alive) setRoomInfo({ loading: false, exists: true, offline: true });
      });
    return () => {
      alive = false;
    };
  }, [code]);

  /* ---------------- server limits (upload size) ---------------- */

  useEffect(() => {
    let alive = true;
    fetch("/api/health")
      .then((r) => r.json())
      .then((j) => {
        if (alive && j?.ok) setMaxUploadMb(j.data.max_upload_mb || null);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  /* ---------------- join ---------------- */

  const performJoin = useCallback(
    (joinName, joinPass) => {
      const cleanName = String(joinName || "").trim().slice(0, 30) || "Guest";
      const pass = String(joinPass || "");
      setPhase("joining");
      setErrorMsg("");

      const emitJoin = () => {
        socket.emit("room:join", { code, name: cleanName, password: pass, userId: userIdRef.current }, (res) => {
          if (!res || !res.ok) {
            joinedRef.current = false;
            setPhase("form");
            if (res?.needPassword) setNeedPassword(true);
            setErrorMsg(res?.error || "Couldn't join the room. Check the code and try again.");
            return;
          }
          joinedRef.current = true;
          credRef.current = { name: cleanName, password: pass };
          try {
            localStorage.setItem("wp-name", cleanName);
            if (pass) sessionStorage.setItem(`wp-pass-${code}`, pass);
          } catch {}
          setNeedPassword(false);
          setYou(res.you);
          setMovie(res.state.movie || null);
          setSync(res.state.playback || null);
          setSubtitles(res.state.subtitles || []);
          setTtlHours(res.state.ttlHours || 24);
          setMessages(res.state.messages || []);
          setUsers(res.state.users || []);
          setHostId(res.state.hostId ?? null);
          setControlMode(res.state.controlMode || "everyone");
          setPhase("joined");
          setErrorMsg("");
          setUnread(0);
        });
      };

      if (socket.connected) emitJoin();
      else {
        socket.connect();
        socket.once("connect", emitJoin);
      }
    },
    [code]
  );

  const performJoinRef = useRef(performJoin);
  performJoinRef.current = performJoin;

  // Auto-join when we already know the visitor's name (e.g. arrived from the home page)
  useEffect(() => {
    if (roomInfo.loading || roomInfo.exists !== true) return;
    if (autoJoinedRef.current || joinedRef.current) return;
    const autoName = location.state?.name || savedName();
    // If the room needs a password we don't have yet, stop at the gate and ask for it
    if (roomInfo.hasPassword && !initialPassRef.current) return;
    if (autoName && String(autoName).trim()) {
      autoJoinedRef.current = true;
      performJoinRef.current(autoName, initialPassRef.current);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomInfo.loading, roomInfo.exists, roomInfo.hasPassword]);

  /* ---------------- socket wiring (once) ---------------- */

  useEffect(() => {
    const reactionTimers = reactionTimersRef.current;

    const onConnect = () => {
      setConnected(true);
      if (joinedRef.current) {
        // Reconnected after a drop — take our seat again and pull fresh state
        performJoinRef.current(credRef.current.name, credRef.current.password);
      }
    };
    const onDisconnect = () => setConnected(false);
    const onConnectError = () => setConnected(false);

    const onSync = (payload) => setSync(payload);
    const onUsers = (payload) => {
      setUsers(payload.users || []);
      setHostId(payload.hostId ?? null);
      setControlMode(payload.controlMode || "everyone");
      setYou((prev) => (prev ? { ...prev, isHost: prev.id === payload.hostId } : prev));
    };
    const onChatNew = (msg) => {
      if (!msg || !msg.id) return;
      setMessages((prev) => {
        if (prev.some((m) => m.id === msg.id)) return prev;
        return [...prev.slice(-299), msg];
      });
      if (msg.type === "chat" && !chatOpenRef.current && msg.userId !== userIdRef.current) {
        setUnread((n) => n + 1);
      }
    };
    const onChatReaction = ({ messageId, reactions: r }) => {
      setMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, reactions: r || {} } : m)));
    };
    const onReactionNew = (r) => {
      if (!r?.id) return;
      setReactions((prev) => [...prev.slice(-40), r]);
      const timer = setTimeout(() => {
        setReactions((prev) => prev.filter((x) => x.id !== r.id));
        reactionTimers.delete(r.id);
      }, 3600);
      reactionTimers.set(r.id, timer);
    };
    const onMovieChanged = (payload) => {
      setMovie(payload.movie || null);
      setSync(payload.playback || null);
      setSubtitles(payload.subtitles || []);
    };
    const onSubtitlesUpdated = (payload) => setSubtitles(payload.subtitles || []);
    const onRoomError = ({ message } = {}) => {
      if (message) showToast(message, "error");
    };

    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    socket.on("connect_error", onConnectError);
    socket.on("sync:state", onSync);
    socket.on("users:updated", onUsers);
    socket.on("chat:new", onChatNew);
    socket.on("chat:reaction", onChatReaction);
    socket.on("reaction:new", onReactionNew);
    socket.on("movie:changed", onMovieChanged);
    socket.on("subtitles:updated", onSubtitlesUpdated);
    socket.on("room:error", onRoomError);

    setConnected(socket.connected);

    return () => {
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      socket.off("connect_error", onConnectError);
      socket.off("sync:state", onSync);
      socket.off("users:updated", onUsers);
      socket.off("chat:new", onChatNew);
      socket.off("chat:reaction", onChatReaction);
      socket.off("reaction:new", onReactionNew);
      socket.off("movie:changed", onMovieChanged);
      socket.off("subtitles:updated", onSubtitlesUpdated);
      socket.off("room:error", onRoomError);
      for (const t of reactionTimers.values()) clearTimeout(t);
      reactionTimers.clear();
      joinedRef.current = false;
      try {
        socket.emit("room:leave");
      } catch {}
      socket.disconnect();
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---------------- handlers ---------------- */

  function handleJoinSubmit(e) {
    e.preventDefault();
    const n = name.trim().slice(0, 30) || "Guest";
    try {
      localStorage.setItem("wp-name", n);
    } catch {}
    performJoin(n, password);
  }

  const handleSend = useCallback(
    (text) => {
      socket.emit("chat:send", { text }, (res) => {
        if (res && !res.ok && res.error) showToast(res.error, "error");
      });
    },
    [showToast]
  );

  const handleReact = useCallback((messageId, emoji) => {
    socket.emit("chat:react", { messageId, emoji });
  }, []);

  const handleFloatingReaction = useCallback((emoji) => {
    socket.emit("reaction:send", { emoji });
  }, []);

  const openPicker = useCallback((tab = "link") => setPicker({ open: true, tab }), []);
  const closePicker = useCallback(() => setPicker((p) => ({ ...p, open: false })), []);

  const isHost = Boolean(you && hostId === you.id);
  const canControl = controlMode === "everyone" || isHost;

  function handleModeChange(e) {
    const mode = e.target.value;
    socket.emit("control:mode", { mode }, (res) => {
      if (res && !res.ok) showToast(res.error || "Couldn't change the control mode.", "error");
      else showToast(mode === "host-only" ? "Host-only control is on" : "Everyone can control playback now");
    });
  }

  function handleTransferHost(targetUserId) {
    if (!isHost || targetUserId === you?.id) return;
    socket.emit("host:transfer", { userId: targetUserId }, (res) => {
      if (res && !res.ok) showToast(res.error || "Couldn't transfer the host role.", "error");
    });
  }

  async function handleCopyInvite() {
    const link = `${window.location.origin}/room/${code}`;
    const ok = await copyText(link);
    showToast(ok ? "Invite link copied — send it to your friends" : `Couldn't copy automatically. Link: ${link}`, ok ? "success" : "error");
  }

  /* ---------------- gate screen ---------------- */

  if (phase !== "joined") {
    return (
      <div className="room-gate">
        <div className="home-glow glow-a" aria-hidden="true" />
        <div className="home-glow glow-b" aria-hidden="true" />
        <div className="gate-card card">
          <Link to="/" className="brand gate-brand">
            <Logo size={34} />
            <span className="brand-name">
              Watch<span>Party</span>
            </span>
          </Link>

          <div className="gate-icon">
            <LogInIcon size={24} />
          </div>
          <h1 className="gate-title">
            Joining room <span className="code-chip static">{code}</span>
          </h1>

          {roomInfo.loading ? (
            <div className="gate-loading">
              <Spinner size={22} />
              <span>Checking the room…</span>
            </div>
          ) : roomInfo.exists === false ? (
            <>
              <div className="alert error" role="alert">
                <AlertCircleIcon size={18} />
                <span>{roomInfo.error}</span>
              </div>
              <Link to="/" className="btn primary big full">
                <ArrowLeftIcon size={18} /> Back to home
              </Link>
            </>
          ) : phase === "joining" ? (
            <div className="gate-loading">
              <Spinner size={24} />
              <span>Taking you into the room…</span>
            </div>
          ) : (
            <form onSubmit={handleJoinSubmit} className="gate-form">
              {roomInfo?.movie?.name && (
                <div className="gate-movie">
                  <FilmIcon size={16} />
                  <span>
                    Now showing: <b>{roomInfo.movie.name}</b>
                  </span>
                </div>
              )}
              {errorMsg && (
                <div className="alert error" role="alert">
                  <AlertCircleIcon size={18} />
                  <span>{errorMsg}</span>
                </div>
              )}

              <label className="field">
                <span className="field-label">Your name</span>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Alex"
                  maxLength={30}
                  autoComplete="off"
                  autoFocus
                />
              </label>

              {(needPassword || password || roomInfo?.hasPassword) && (
                <label className="field">
                  <span className="field-label">
                    Room password <LockIcon size={13} />
                  </span>
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter the room password"
                    autoComplete="off"
                  />
                </label>
              )}

              <button type="submit" className="btn primary big full">
                Join room <ArrowRightIcon size={18} />
              </button>
            </form>
          )}

          <Link to="/" className="back-link">
            <ArrowLeftIcon size={15} /> Back to home
          </Link>
        </div>
      </div>
    );
  }

  /* ---------------- main room ---------------- */

  return (
    <div className="room-page">
      <header className="room-top">
        <div className="room-top-inner">
          <Link to="/" className="brand room-brand" title="Back to home">
            <Logo size={32} />
            <span className="brand-name hide-sm">
              Watch<span>Party</span>
            </span>
          </Link>

          <button type="button" className="code-chip tap" onClick={handleCopyInvite} title="Copy invite link">
            <span className="code-label">Room</span>
            <b>{code}</b>
            <CopyIcon size={14} />
          </button>

          <button type="button" className="btn ghost small hide-md" onClick={handleCopyInvite}>
            <LinkIcon size={15} /> Copy invite link
          </button>

          <span
            className={`conn-pill ${connected ? "on" : "off"}`}
            title={connected ? "Connected — everything is live" : "Connection lost — reconnecting…"}
          >
            {connected ? <span className="conn-dot" /> : <Spinner size={13} />}
            <span className="hide-xs">{connected ? "Live" : "Reconnecting…"}</span>
          </span>

          <div className="spacer" />

          {isHost ? (
            <label className="mode-select" title="Choose who can play, pause, seek and change speed">
              <CrownIcon size={15} className="mode-icon" />
              <select value={controlMode} onChange={handleModeChange} aria-label="Control mode">
                <option value="everyone">Everyone controls</option>
                <option value="host-only">Host only</option>
              </select>
              <ChevronDownIcon size={13} className="mode-chevron" />
            </label>
          ) : (
            <span
              className={`mode-badge ${controlMode === "host-only" ? "host-only" : ""}`}
              title={
                controlMode === "everyone"
                  ? "Anyone in the room can play, pause and seek"
                  : "Only the host can play, pause and seek"
              }
            >
              {controlMode === "everyone" ? <UsersIcon size={15} /> : <CrownIcon size={15} />}
              <span className="hide-xs">{controlMode === "everyone" ? "Everyone controls" : "Host only"}</span>
            </span>
          )}

          <button
            type="button"
            className="btn ghost small chat-toggle"
            onClick={() => setChatOpen((o) => !o)}
            title={chatOpen ? "Close chat" : "Open chat"}
            aria-label="Toggle chat"
          >
            <ChatIcon size={16} />
            <span className="hide-xs">Chat</span>
            {unread > 0 && <span className="badge">{unread > 99 ? "99+" : unread}</span>}
          </button>
        </div>
      </header>

      <div className={`room-layout ${chatOpen ? "chat-open" : "chat-closed"}`}>
        <main className="room-main">
          <Player
            key={movie?.id || "no-movie"}
            movie={movie}
            sync={sync}
            canControl={canControl}
            socket={socket}
            showToast={showToast}
            reactions={reactions}
            subtitles={subtitles}
            onOpenPicker={openPicker}
          />

          <section className="members-bar card" aria-label="People in this room">
            <div className="members-head">
              <span className="members-title">
                <UsersIcon size={16} /> Watching now
                <span className="count">{users.length}</span>
              </span>
              <span className="room-ttl" title="Inactive rooms are removed automatically to keep the server clean">
                <ClockIcon size={14} />
                Deleted {ttlHours}h after last activity
              </span>
            </div>

            <div className="members">
              {users.map((u) => {
                const self = u.id === you?.id;
                const canPromote = isHost && !self && !u.isHost;
                return (
                  <button
                    key={u.id}
                    type="button"
                    className={`member ${u.isHost ? "host" : ""} ${self ? "self" : ""}`}
                    onClick={() => handleTransferHost(u.id)}
                    disabled={!canPromote}
                    title={
                      u.isHost
                        ? `${u.name} — host`
                        : canPromote
                          ? `Click to make ${u.name} the host`
                          : u.buffering
                            ? `${u.name} is buffering…`
                            : u.name
                    }
                  >
                    <span className="member-avatar" style={{ background: u.color || "#7c6cff" }}>
                      {(u.name || "?").trim().charAt(0).toUpperCase()}
                    </span>
                    <span className="member-name">
                      {u.name}
                      {self && <em>you</em>}
                    </span>
                    {u.isHost && (
                      <span className="member-crown" title="Host">
                        <CrownIcon size={14} />
                      </span>
                    )}
                    {u.buffering && <Spinner size={13} className="member-buffer" />}
                  </button>
                );
              })}
            </div>

            {isHost && users.length > 1 && (
              <p className="members-hint">
                <InfoIcon size={14} /> You're the host — click any member to make them the host.
              </p>
            )}
          </section>

          <p className="shortcut-hint">
            <kbd>Space</kbd> play / pause <span className="sep">·</span> <kbd>←</kbd> <kbd>→</kbd> seek 5s
            <span className="sep">·</span> <kbd>F</kbd> fullscreen <span className="sep">·</span> <kbd>M</kbd> mute
          </p>
        </main>

        <aside className={`room-side card ${chatOpen ? "open" : ""}`} aria-label="Live chat">
          <Chat
            messages={messages}
            you={you}
            onSend={handleSend}
            onReact={handleReact}
            onFloatingReaction={handleFloatingReaction}
            onClose={() => setChatOpen(false)}
          />
        </aside>

        {chatOpen && <div className="side-backdrop" onClick={() => setChatOpen(false)} />}
      </div>

      <MediaPicker
        open={picker.open}
        initialTab={picker.tab}
        onClose={closePicker}
        roomCode={code}
        token={you?.token || null}
        socket={socket}
        showToast={showToast}
        canControl={canControl}
        subtitles={subtitles}
        maxUploadMb={maxUploadMb}
      />

      {toast && (
        <div className={`toast ${toast.type || "info"}`} role="status" key={toast.id}>
          {toast.type === "success" ? (
            <CheckCircleIcon size={18} />
          ) : toast.type === "error" ? (
            <AlertCircleIcon size={18} />
          ) : (
            <InfoIcon size={18} />
          )}
          <span>{toast.text}</span>
        </div>
      )}
    </div>
  );
}
