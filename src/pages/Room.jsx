import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import socket from "../socket.js";
import Player from "../components/Player.jsx";
import Chat from "../components/Chat.jsx";
import { copyText, getUserId } from "../lib/format.js";

export default function Room() {
  const { code: rawCode } = useParams();
  const code = (rawCode || "").toUpperCase();
  const location = useLocation();

  const userIdRef = useRef(null);
  if (!userIdRef.current) userIdRef.current = getUserId();

  const initialPassRef = useRef(location.state?.password || sessionStorage.getItem(`wp-pass-${code}`) || "");

  const [name, setName] = useState(location.state?.name || localStorage.getItem("wp-name") || "");
  const [password, setPassword] = useState(initialPassRef.current);
  const [needPassword, setNeedPassword] = useState(false);
  const [phase, setPhase] = useState("form"); // form | joining | joined
  const [errorMsg, setErrorMsg] = useState("");

  const [you, setYou] = useState(null);
  const [movie, setMovie] = useState(null);
  const [sync, setSync] = useState(null);
  const [messages, setMessages] = useState([]);
  const [users, setUsers] = useState([]);
  const [hostId, setHostId] = useState(null);
  const [controlMode, setControlMode] = useState("everyone");
  const [reactions, setReactions] = useState([]);
  const [toast, setToast] = useState("");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [connected, setConnected] = useState(socket.connected);

  const joinedRef = useRef(false);
  const credRef = useRef({ name: "", password: "" });
  const sidebarOpenRef = useRef(false);
  const toastTimerRef = useRef(null);
  const autoJoinedRef = useRef(false);

  useEffect(() => {
    sidebarOpenRef.current = sidebarOpen;
    if (sidebarOpen) setUnread(0);
  }, [sidebarOpen]);

  const showToast = useCallback((msg) => {
    setToast(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(""), 2800);
  }, []);

  const performJoin = useCallback(
    (joinName, joinPass) => {
      const cleanName = String(joinName || "").trim().slice(0, 30) || "অতিথি";
      const pass = String(joinPass || "");
      setPhase("joining");
      setErrorMsg("");

      const emitJoin = () => {
        socket.emit("room:join", { code, name: cleanName, password: pass, userId: userIdRef.current }, (res) => {
          if (!res || !res.ok) {
            joinedRef.current = false;
            setPhase("form");
            if (res?.needPassword) setNeedPassword(true);
            setErrorMsg(res?.error || "রুমে যোগ দেওয়া যায়নি। কোডটি আবার দেখে নিন।");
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
          setMovie(res.state.movie);
          setSync(res.state.playback);
          setMessages(res.state.messages || []);
          setUsers(res.state.users || []);
          setHostId(res.state.hostId);
          setControlMode(res.state.controlMode);
          setPhase("joined");
          setErrorMsg("");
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

  // সকেট লিসেনার ও অটো-জয়েন (মাউন্টে একবার)
  useEffect(() => {
    const onConnect = () => {
      setConnected(true);
      if (joinedRef.current) {
        // রিকানেক্ট হলে আবার জয়েন করি
        performJoinRef.current(credRef.current.name, credRef.current.password);
      }
    };
    const onDisconnect = () => setConnected(false);
    const onConnectError = () => {
      setConnected(false);
      if (phase !== "joined") {
        // প্রথম কানেকশনেই ব্যর্থ হলে ব্যবহারকারীকে জানাই
      }
    };

    const onSync = (payload) => setSync(payload);
    const onUsers = (payload) => {
      setUsers(payload.users || []);
      setHostId(payload.hostId ?? null);
      setControlMode(payload.controlMode || "everyone");
      setYou((prev) => (prev ? { ...prev, isHost: prev.id === payload.hostId } : prev));
    };
    const onChatNew = (msg) => {
      setMessages((prev) => {
        if (prev.some((m) => m.id === msg.id)) return prev;
        return [...prev.slice(-199), msg];
      });
      if (msg.type === "chat" && !sidebarOpenRef.current && msg.userId !== userIdRef.current) {
        setUnread((n) => n + 1);
      }
    };
    const onChatReaction = ({ messageId, reactions: r }) => {
      setMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, reactions: r || {} } : m)));
    };
    const onReactionNew = (r) => {
      setReactions((prev) => [...prev.slice(-30), r]);
      setTimeout(() => {
        setReactions((prev) => prev.filter((x) => x.id !== r.id));
      }, 3400);
    };
    const onMovieChanged = ({ movie: mv, playback }) => {
      setMovie(mv);
      setSync(playback);
    };
    const onRoomError = ({ message } = {}) => {
      if (message) showToast(message);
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
    socket.on("room:error", onRoomError);

    // অটো-জয়েন: নাম জানা থাকলে (হোম থেকে এসেছে বা আগে থেকে সেভ করা)
    if (!autoJoinedRef.current) {
      autoJoinedRef.current = true;
      const autoName = location.state?.name || localStorage.getItem("wp-name");
      if (autoName && String(autoName).trim()) {
        performJoinRef.current(autoName, initialPassRef.current);
      }
    }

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
      socket.off("room:error", onRoomError);
      joinedRef.current = false;
      try {
        socket.emit("room:leave");
      } catch {}
      socket.disconnect();
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function handleJoinSubmit(e) {
    e.preventDefault();
    const n = name.trim().slice(0, 30) || "অতিথি";
    try {
      localStorage.setItem("wp-name", n);
    } catch {}
    performJoin(n, password);
  }

  const handleSend = useCallback(
    (text) => {
      socket.emit("chat:send", { text }, (res) => {
        if (res && !res.ok && res.error) showToast(res.error);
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

  const isHost = Boolean(you && hostId === you.id);
  const canControl = controlMode === "everyone" || isHost;

  function handleModeChange(e) {
    const mode = e.target.value;
    socket.emit("control:mode", { mode }, (res) => {
      if (res && !res.ok) showToast(res.error || "মোড বদলানো যায়নি।");
    });
  }

  function handleTransferHost(targetUserId) {
    if (!isHost || targetUserId === you?.id) return;
    socket.emit("host:transfer", { userId: targetUserId }, (res) => {
      if (res && !res.ok) showToast(res.error || "হোস্ট বদলানো যায়নি।");
      else showToast("হোস্ট বদলানো হয়েছে 👑");
    });
  }

  async function handleCopyInvite() {
    const link = `${window.location.origin}/room/${code}`;
    const ok = await copyText(link);
    showToast(ok ? "ইনভাইট লিংক কপি হয়েছে ✅" : `কপি করা যায়নি — লিংক: ${link}`);
  }

  // ---------- জয়েন করার আগের স্ক্রিন ----------
  if (phase !== "joined") {
    return (
      <div className="room-gate">
        <div className="gate-card card">
          <Link to="/" className="brand">
            🎬 Watch Party
          </Link>
          <h2>
            রুম <span className="code-chip">{code}</span>
          </h2>
          {phase === "joining" ? (
            <div className="joining">
              <div className="spinner" />
              <p>রুমে ঢোকা হচ্ছে…</p>
            </div>
          ) : (
            <form onSubmit={handleJoinSubmit} className="gate-form">
              {errorMsg && <div className="alert error">⚠️ {errorMsg}</div>}
              <label>
                আপনার নাম
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="যেমন: রাফি"
                  maxLength={30}
                  autoComplete="off"
                  autoFocus
                />
              </label>
              {(needPassword || password) && (
                <label>
                  রুম পাসওয়ার্ড
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="পাসওয়ার্ড লিখুন"
                    autoComplete="off"
                  />
                </label>
              )}
              {!needPassword && !password && <p className="hint">রুমে পাসওয়ার্ড থাকলে পরের ধাপে সেটি চাইবে।</p>}
              <button type="submit" className="btn primary big">
                রুমে প্রবেশ করুন →
              </button>
            </form>
          )}
          <Link to="/" className="back-link">
            ← হোমে ফিরুন
          </Link>
        </div>
      </div>
    );
  }

  // ---------- মূল রুম ----------
  return (
    <div className="room-page">
      <header className="room-top">
        <Link to="/" className="brand">
          🎬 Watch Party
        </Link>
        <button
          type="button"
          className="code-chip tap"
          onClick={handleCopyInvite}
          title="ক্লিক করলে ইনভাইট লিংক কপি হবে"
        >
          রুম: <b>{code}</b> 📋
        </button>
        <button type="button" className="btn ghost small hide-mobile" onClick={handleCopyInvite}>
          🔗 ইনভাইট লিংক কপি
        </button>
        <span className={`conn-dot ${connected ? "on" : "off"}`} title={connected ? "কানেক্টেড" : "সংযোগ বিচ্ছিন্ন"}>
          ● {connected ? "লাইভ" : "রিকানেক্ট হচ্ছে…"}
        </span>

        <div className="spacer" />

        {isHost ? (
          <label className="mode-select" title="কে প্লে/পজ/সিক করতে পারবে">
            🎛️{" "}
            <select value={controlMode} onChange={handleModeChange}>
              <option value="everyone">সবাই নিয়ন্ত্রণ করবে</option>
              <option value="host-only">শুধু হোস্ট</option>
            </select>
          </label>
        ) : (
          <span className="mode-badge">
            {controlMode === "everyone" ? "🎛️ সবাই নিয়ন্ত্রণ করতে পারবে" : "👑 শুধু হোস্ট নিয়ন্ত্রণ করবে"}
          </span>
        )}

        <button type="button" className="btn ghost small chat-toggle-btn" onClick={() => setSidebarOpen((o) => !o)}>
          💬 চ্যাট
          {unread > 0 && <span className="badge">{unread}</span>}
        </button>
      </header>

      <div className="room-body">
        <main className="room-main">
          <Player
            key={movie?.id || "no-movie"}
            movie={movie}
            sync={sync}
            canControl={canControl}
            socket={socket}
            showToast={showToast}
            reactions={reactions}
          />

          <section className="members-bar">
            <div className="members-title">👥 দেখছেন ({users.length})</div>
            <div className="members">
              {users.map((u) => {
                const self = u.id === you?.id;
                return (
                  <button
                    key={u.id}
                    type="button"
                    className={`member ${u.isHost ? "host" : ""}`}
                    style={{ borderColor: u.color }}
                    onClick={() => handleTransferHost(u.id)}
                    disabled={!isHost || self}
                    title={
                      u.isHost
                        ? `${u.name} — হোস্ট`
                        : isHost && !self
                          ? `${u.name} — ক্লিক করলে হোস্ট হবে`
                          : u.name
                    }
                  >
                    <span className="member-dot" style={{ background: u.color }} />
                    {u.name}
                    {self ? " (আপনি)" : ""}
                    {u.isHost ? " 👑" : ""}
                    {u.buffering ? " ⏳" : ""}
                  </button>
                );
              })}
            </div>
          </section>
        </main>

        <aside className={`room-side ${sidebarOpen ? "open" : ""}`}>
          <Chat
            messages={messages}
            you={you}
            onSend={handleSend}
            onReact={handleReact}
            onFloatingReaction={handleFloatingReaction}
          />
        </aside>

        {sidebarOpen && <div className="side-backdrop" onClick={() => setSidebarOpen(false)} />}
      </div>

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
