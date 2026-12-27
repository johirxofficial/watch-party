import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Logo,
  ArrowRightIcon,
  PlayIcon,
  PauseIcon,
  VolumeIcon,
  MaximizeIcon,
  SendIcon,
  SyncIcon,
  YoutubeIcon,
  DriveIcon,
  LinkIcon,
  UploadIcon,
  CaptionsIcon,
  ChatIcon,
  ClockIcon,
  ShieldIcon,
  UsersIcon,
  LockIcon,
  ClapperIcon,
  GlobeIcon,
  AlertCircleIcon,
  Spinner,
} from "../components/Icons.jsx";
import FilmFrame from "../components/FilmFrame.jsx";
import { useGlobalPresence, usePresenceHeartbeat } from "../hooks/usePresence.js";

const FEATURES = [
  {
    icon: SyncIcon,
    title: "In sync to the frame",
    text: "Play, pause, seek or change speed and every player in the room follows in real time. Drift is corrected automatically.",
  },
  {
    icon: YoutubeIcon,
    title: "Any video link",
    text: "YouTube videos, public Google Drive files, MP4 and WebM links, and HLS live streams all play in the same room.",
  },
  {
    icon: UploadIcon,
    title: "Upload from your device",
    text: "Drop in a video from your computer or phone and it starts for everyone. No third-party host involved.",
  },
  {
    icon: CaptionsIcon,
    title: "Shared subtitles",
    text: "Upload .srt or .vtt tracks once. Anyone in the room can switch them on, change the track or turn them off.",
  },
  {
    icon: ChatIcon,
    title: "Chat and reactions",
    text: "A live chat sits beside the player. React to messages or float emoji across everyone's screen at the best moments.",
  },
  {
    icon: ShieldIcon,
    title: "Private by default",
    text: "Add a password to any room. There are no accounts, and rooms, chat and uploads are deleted after 24 hours of inactivity.",
  },
];

const STEPS = [
  {
    title: "Create a room",
    text: "Pick a name, paste a video link if you have one, and set a password if the room should stay private.",
  },
  {
    title: "Share one link",
    text: "Send the invite link or the short room code. Friends join from a browser on any device, with no app to install.",
  },
  {
    title: "Press play",
    text: "Playback stays together while chat and reactions run alongside the video. One play button moves everyone.",
  },
];

const SOURCE_ITEMS = [
  { icon: YoutubeIcon, label: "YouTube" },
  { icon: DriveIcon, label: "Google Drive" },
  { icon: LinkIcon, label: "MP4 / WebM" },
  { icon: GlobeIcon, label: "HLS" },
  { icon: UploadIcon, label: "Device uploads" },
];

function plural(n, one, many) {
  return n === 1 ? one : many;
}

export default function Home() {
  const navigate = useNavigate();
  const presence = useGlobalPresence();
  usePresenceHeartbeat();

  const [name, setName] = useState(() => {
    try {
      return localStorage.getItem("wp-name") || "";
    } catch {
      return "";
    }
  });

  // Create room form
  const [link, setLink] = useState("");
  const [password, setPassword] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState("");

  // Join room form
  const [code, setCode] = useState("");
  const [joinName, setJoinName] = useState(name);
  const [joinError, setJoinError] = useState("");

  const [server, setServer] = useState(null);

  const createSectionRef = useRef(null);
  const joinSectionRef = useRef(null);

  useEffect(() => {
    try {
      if (name) localStorage.setItem("wp-name", name);
    } catch {}
  }, [name]);

  useEffect(() => {
    let alive = true;
    fetch("/api/health")
      .then((r) => r.json())
      .then((j) => {
        if (alive && j?.ok) setServer(j.data);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  function scrollTo(ref) {
    ref.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  async function handleCreate(e) {
    e.preventDefault();
    if (creating) return;
    const cleanName = (name.trim() || "Guest").slice(0, 30);
    setCreating(true);
    setCreateError("");
    try {
      const res = await fetch("/api/rooms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: password.trim(), movieUrl: link.trim() }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        setCreateError(json?.error?.message || "Could not create the room. Please try again.");
        return;
      }
      try {
        localStorage.setItem("wp-name", cleanName);
      } catch {}
      navigate(`/room/${json.data.code}`, {
        state: { name: cleanName, password: password.trim() },
      });
    } catch {
      setCreateError("Network error — is the server running? Please try again.");
    } finally {
      setCreating(false);
    }
  }

  function handleJoin(e) {
    e.preventDefault();
    const cleanCode = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (cleanCode.length < 4) {
      setJoinError("Enter the room code you received (at least 4 characters).");
      return;
    }
    const cleanName = (joinName.trim() || "Guest").slice(0, 30);
    try {
      localStorage.setItem("wp-name", cleanName);
    } catch {}
    navigate(`/room/${cleanCode}`, { state: { name: cleanName } });
  }

  const onlineNow = presence.ready ? presence.online : null;

  const presenceLine = !presence.ready
    ? "Checking who's online…"
    : presence.online === 0
      ? "No one online right now — open a room and be the first"
      : `${presence.online} ${plural(presence.online, "person", "people")} online now · ${
          presence.rooms === 0
            ? "no live rooms yet"
            : `${presence.rooms} live ${plural(presence.rooms, "room", "rooms")}`
        }`;

  return (
    <div className="home">
      <header className="site-nav container">
        <a className="brand" href="#top" aria-label="WatchParty home">
          <Logo size={30} />
          <span className="brand-name">WatchParty</span>
        </a>
        <nav className="nav-links" aria-label="Main navigation">
          <a href="#features">Features</a>
          <a href="#how">How it works</a>
          <a href="#create">Create room</a>
        </nav>
        <div className="nav-side">
          <span
            className={`nav-presence ${onlineNow > 0 ? "is-live" : ""}`}
            title="People connected to this server right now"
          >
            <span className={`dot-live ${onlineNow > 0 ? "" : "is-idle"}`} aria-hidden="true" />
            <span className="nav-presence-label">{onlineNow === null ? "Connecting" : `${onlineNow} online`}</span>
          </span>
          <button type="button" className="btn primary small nav-cta" onClick={() => scrollTo(createSectionRef)}>
            Start a room
          </button>
        </div>
      </header>

      <main id="top">
        {/* ---------- Hero ---------- */}
        <section className="hero container">
          <div className="hero-copy">
            <p className="live-note" role="status" aria-live="polite">
              <span className={`dot-live ${onlineNow > 0 ? "" : "is-idle"}`} aria-hidden="true" />
              {presenceLine}
            </p>
            <h1 className="hero-title">
              Movie night,
              <br />
              in sync<span className="accent-dot">.</span>
            </h1>
            <p className="hero-sub">
              WatchParty keeps everyone on the same frame. Create a room, share one link and watch YouTube, Google
              Drive, direct video links or your own uploads together, with live chat beside the player.
            </p>
            <div className="hero-actions">
              <button type="button" className="btn primary big" onClick={() => scrollTo(createSectionRef)}>
                <ClapperIcon size={18} />
                Create a room
              </button>
              <button type="button" className="btn ghost big" onClick={() => scrollTo(joinSectionRef)}>
                Join with a code
                <ArrowRightIcon size={17} />
              </button>
            </div>
            <ul className="hero-points">
              <li>No account needed</li>
              <li>Works on any device</li>
              <li>Rooms expire after 24h</li>
            </ul>
          </div>

          {/* Product preview: a room mid-playback */}
          <div className="hero-preview" aria-hidden="true">
            <div className="preview-window">
            <div className="preview-player">
              <div className="preview-top">
                <span className="preview-room">
                  <span className="preview-code">Room K7M2QX</span>
                </span>
                <span className="preview-sync">
                  <SyncIcon size={14} />
                  In sync
                </span>
              </div>
              <div className="preview-screen">
                <FilmFrame />
                <div className="preview-title">
                  <span className="preview-eyebrow">Now playing</span>
                  <strong>North of the Lake</strong>
                  <span className="preview-meta">Short film · 9:10</span>
                </div>
                <span className="preview-badge">
                  <span className={`dot-live ${onlineNow > 0 ? "" : "is-idle"}`} />
                  {onlineNow === null ? "Live" : onlineNow === 1 ? "1 online" : `${onlineNow} online`}
                </span>
                <div className="preview-controls">
                  <div className="preview-progress">
                    <span style={{ width: "46%" }} />
                  </div>
                  <div className="preview-row">
                    <PauseIcon size={16} />
                    <VolumeIcon size={16} />
                    <span className="preview-time">04:12 / 09:10</span>
                    <span className="spacer" />
                    <CaptionsIcon size={16} />
                    <MaximizeIcon size={16} />
                  </div>
                </div>
              </div>
            </div>

            <div className="preview-chat">
              <div className="preview-chat-head">
                <span className="preview-chat-title">
                  <ChatIcon size={15} />
                  Live chat
                </span>
                <span className="preview-online">
                  <span className={`dot-live ${onlineNow > 0 ? "" : "is-idle"}`} />
                  {onlineNow === null ? "Live" : `${onlineNow} online`}
                </span>
              </div>
              <div className="preview-msg">
                <span className="preview-avatar a1">M</span>
                <div className="preview-msg-body">
                  <span className="preview-msg-name">Maya</span>
                  <p className="preview-msg-text">Press play when everyone's ready</p>
                </div>
              </div>
              <div className="preview-msg">
                <span className="preview-avatar a2">A</span>
                <div className="preview-msg-body">
                  <span className="preview-msg-name">Arif</span>
                  <p className="preview-msg-text">Ready. That opening shot is something else</p>
                  <span className="preview-chip">🔥 2</span>
                </div>
              </div>
              <div className="preview-msg preview-msg-extra">
                <span className="preview-avatar a3">S</span>
                <div className="preview-msg-body">
                  <span className="preview-msg-name">Sam</span>
                  <p className="preview-msg-text">Synced on my phone, audio is clear</p>
                </div>
              </div>
              <div className="preview-input">
                <span>Message the room</span>
                <SendIcon size={14} />
              </div>
            </div>
            </div>
          </div>
        </section>

        {/* ---------- Create / Join ---------- */}
        <section className="action-grid container">
          <form id="create" className="card action-card create-card" onSubmit={handleCreate} ref={createSectionRef}>
            <div className="card-head">
              <h2>Create a room</h2>
              <p>Start a watch party and invite others with one link.</p>
            </div>

            {createError && (
              <div className="alert error" role="alert">
                <AlertCircleIcon size={18} />
                <span>{createError}</span>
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
              />
            </label>

            <label className="field">
              <span className="field-label">
                Video link <em>optional</em>
              </span>
              <input
                value={link}
                onChange={(e) => setLink(e.target.value)}
                placeholder="YouTube, Drive, MP4 or HLS link"
                autoComplete="off"
                spellCheck={false}
                disabled={creating}
              />
              <span className="field-hint">
                Leave this empty to choose or upload a video after you enter the room.
              </span>
            </label>

            <label className="field">
              <span className="field-label">
                Room password <em>optional</em>
              </span>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Leave empty for an open room"
                maxLength={60}
                autoComplete="new-password"
                disabled={creating}
              />
            </label>

            <button type="submit" className="btn primary big full" disabled={creating}>
              {creating ? (
                <>
                  <Spinner size={18} /> Creating room…
                </>
              ) : (
                <>
                  Create room <ArrowRightIcon size={17} />
                </>
              )}
            </button>

            <div className="source-list" aria-label="Supported video sources">
              {SOURCE_ITEMS.map(({ icon: Icon, label }) => (
                <span className="source-item" key={label}>
                  <Icon size={14} /> {label}
                </span>
              ))}
            </div>
          </form>

          <form id="join" className="card action-card join-card" onSubmit={handleJoin} ref={joinSectionRef}>
            <div className="card-head">
              <h2>Join a room</h2>
              <p>Have a room code or an invite link? You're one step away.</p>
            </div>

            {joinError && (
              <div className="alert error" role="alert">
                <AlertCircleIcon size={18} />
                <span>{joinError}</span>
              </div>
            )}

            <label className="field">
              <span className="field-label">Room code</span>
              <input
                className="code-input"
                value={code}
                onChange={(e) => {
                  setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10));
                  setJoinError("");
                }}
                placeholder="ABC123"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
              />
            </label>

            <label className="field">
              <span className="field-label">Your name</span>
              <input
                value={joinName}
                onChange={(e) => setJoinName(e.target.value)}
                placeholder="e.g. Sam"
                maxLength={30}
                autoComplete="off"
              />
            </label>

            <button type="submit" className="btn secondary big full">
              Join room <ArrowRightIcon size={17} />
            </button>

            <div className="join-live" role="status" aria-live="polite">
              <span className={`dot-live ${onlineNow > 0 ? "" : "is-idle"}`} aria-hidden="true" />
              <span>
                {!presence.ready
                  ? "Checking who's online…"
                  : presence.online === 0
                    ? "No one is online yet. Create a room and invite a friend."
                    : `${presence.online} ${plural(presence.online, "person", "people")} online · ${
                        presence.rooms === 0
                          ? "no live rooms yet"
                          : `${presence.rooms} live ${plural(presence.rooms, "room", "rooms")}`
                      }`}
              </span>
            </div>

            <div className="join-note">
              <LockIcon size={15} />
              <span>
                Password-protected rooms ask for the password on the next screen. Invite links open the room directly.
              </span>
            </div>
          </form>
        </section>

        {/* ---------- Features ---------- */}
        <section id="features" className="section container">
          <div className="section-head">
            <span className="kicker">What's in the room</span>
            <h2>Everything a watch party needs</h2>
            <p>No plugins, no accounts and no downloads. Open a link in a browser and you are in the room.</p>
          </div>

          <div className="feature-grid">
            {FEATURES.map(({ icon: Icon, title, text }) => (
              <article className="feature-card" key={title}>
                <span className="feature-icon">
                  <Icon size={19} />
                </span>
                <h3>{title}</h3>
                <p>{text}</p>
              </article>
            ))}
          </div>
        </section>

        {/* ---------- How it works ---------- */}
        <section id="how" className="section container">
          <div className="section-head">
            <span className="kicker">How it works</span>
            <h2>Three steps to pressing play</h2>
            <p>From opening this page to watching together takes about a minute.</p>
          </div>
          <div className="steps">
            {STEPS.map(({ title, text }, i) => (
              <article className="step-card" key={title}>
                <span className="step-num">0{i + 1}</span>
                <h3>{title}</h3>
                <p>{text}</p>
              </article>
            ))}
          </div>
        </section>

        {/* ---------- CTA strip ---------- */}
        <section className="cta-section container">
          <div className="cta-strip">
            <div>
              <h2>Your next movie night starts with one link</h2>
              <p>No sign-up. Rooms, chat and uploads delete themselves after 24 hours of inactivity.</p>
            </div>
            <div className="cta-actions">
              <span className="cta-presence">
                <span className={`dot-live ${onlineNow > 0 ? "" : "is-idle"}`} aria-hidden="true" />
                {onlineNow === null ? "Live" : `${onlineNow} online now`}
              </span>
              <button type="button" className="btn primary big" onClick={() => scrollTo(createSectionRef)}>
                <ClapperIcon size={18} />
                Create a room
              </button>
            </div>
          </div>
        </section>
      </main>

      <footer className="site-footer container">
        <div className="footer-brand">
          <Logo size={24} />
          <span className="brand-name">WatchParty</span>
        </div>
        <p className="footer-note">
          <ClockIcon size={15} />
          Rooms, chat history and uploads are deleted after 24 hours of inactivity.
        </p>
        <p className="footer-meta">
          {server
            ? `Self-hosted · Upload limit ${server.max_upload_mb} MB · Rooms live ${server.room_ttl_hours}h after last activity`
            : "Self-hosted watch parties · Works on desktop, tablet and mobile"}
        </p>
      </footer>
    </div>
  );
}
