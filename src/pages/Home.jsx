import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Logo,
  ArrowRightIcon,
  PlayIcon,
  PauseIcon,
  VolumeIcon,
  MaximizeIcon,
  SparklesIcon,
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
  CheckIcon,
  AlertCircleIcon,
  Spinner,
} from "../components/Icons.jsx";

const FEATURES = [
  {
    icon: SyncIcon,
    title: "Perfectly in sync",
    text: "Play, pause, seek or change speed — everyone's player follows in real time, with automatic drift correction.",
  },
  {
    icon: YoutubeIcon,
    title: "Bring any video",
    text: "YouTube links, public Google Drive files, MP4/WebM direct links and HLS (.m3u8) live streams all work.",
  },
  {
    icon: UploadIcon,
    title: "Upload from your device",
    text: "Drop in a local video straight from your phone or computer and it starts playing for the whole room.",
  },
  {
    icon: CaptionsIcon,
    title: "Custom subtitles",
    text: "Upload .srt or .vtt subtitle files, toggle them on or off, and everyone sees the same captions.",
  },
  {
    icon: ChatIcon,
    title: "Live chat & reactions",
    text: "Talk during the movie, react to messages, or send floating emojis across the screen at the best moments.",
  },
  {
    icon: ShieldIcon,
    title: "Private & temporary",
    text: "Password-protected rooms and no accounts. Rooms, chats and uploads are deleted after 24 hours of inactivity.",
  },
];

const STEPS = [
  { icon: ClapperIcon, title: "Create a room", text: "Give it a name, add a video link if you like, and set an optional password." },
  { icon: UsersIcon, title: "Invite your people", text: "Share the invite link or room code. Anyone can join from any device — no app needed." },
  { icon: PlayIcon, title: "Press play together", text: "Chat, react and watch in sync. One person's play button is everyone's play button." },
];

const SOURCE_PILLS = [
  { icon: YoutubeIcon, label: "YouTube" },
  { icon: DriveIcon, label: "Google Drive" },
  { icon: LinkIcon, label: "MP4 / WebM links" },
  { icon: GlobeIcon, label: "HLS streams" },
  { icon: UploadIcon, label: "Device uploads" },
];

export default function Home() {
  const navigate = useNavigate();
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

  return (
    <div className="home">
      <div className="home-glow glow-a" aria-hidden="true" />
      <div className="home-glow glow-b" aria-hidden="true" />

      <header className="site-nav container">
        <a className="brand" href="#top" aria-label="WatchParty home">
          <Logo size={36} />
          <span className="brand-name">
            Watch<span>Party</span>
          </span>
        </a>
        <nav className="nav-links" aria-label="Main navigation">
          <a href="#features">Features</a>
          <a href="#how">How it works</a>
          <a href="#create">Create room</a>
        </nav>
        <button type="button" className="btn primary small" onClick={() => scrollTo(createSectionRef)}>
          <PlayIcon size={16} />
          Start watching
        </button>
      </header>

      <main id="top">
        {/* ---------- Hero ---------- */}
        <section className="hero container">
          <div className="hero-copy">
            <span className="eyebrow">
              <SparklesIcon size={15} />
              Watch together, wherever you are
            </span>
            <h1>
              Movie nights,
              <br />
              <span className="grad-text">together again.</span>
            </h1>
            <p className="hero-sub">
              Create a room, share one link and watch YouTube, Google Drive, direct video links or your own
              uploads in perfect sync — with live chat and reactions for everyone.
            </p>
            <div className="hero-actions">
              <button type="button" className="btn primary big" onClick={() => scrollTo(createSectionRef)}>
                <ClapperIcon size={19} />
                Create a room
                <ArrowRightIcon size={18} />
              </button>
              <button type="button" className="btn ghost big" onClick={() => scrollTo(joinSectionRef)}>
                <LockIcon size={18} />
                Join with a code
              </button>
            </div>
            <ul className="hero-points">
              <li>
                <CheckIcon size={16} /> No account needed
              </li>
              <li>
                <CheckIcon size={16} /> Works on any device
              </li>
              <li>
                <CheckIcon size={16} /> Auto-deletes after 24h
              </li>
            </ul>
          </div>

          {/* Decorative player preview */}
          <div className="hero-visual" aria-hidden="true">
            <div className="mock-player">
              <div className="mock-screen">
                <div className="mock-poster">
                  <span className="mock-poster-orb orb-1" />
                  <span className="mock-poster-orb orb-2" />
                  <span className="mock-poster-orb orb-3" />
                </div>
                <div className="mock-badge">
                  <span className="dot-live" /> Live · 4 watching
                </div>
                <div className="mock-play">
                  <PlayIcon size={26} />
                </div>
                <div className="mock-reactions">
                  <span className="mock-float f1">❤️</span>
                  <span className="mock-float f2">😂</span>
                  <span className="mock-float f3">🔥</span>
                </div>
                <div className="mock-controls">
                  <div className="mock-progress">
                    <span style={{ width: "38%" }} />
                  </div>
                  <div className="mock-controls-row">
                    <PauseIcon size={16} />
                    <VolumeIcon size={16} />
                    <span className="mock-time">12:48 / 1:42:10</span>
                    <span className="mock-spacer" />
                    <CaptionsIcon size={16} />
                    <MaximizeIcon size={16} />
                  </div>
                </div>
              </div>
              <div className="mock-chat">
                <div className="mock-chat-head">
                  <ChatIcon size={14} /> Live chat
                </div>
                <div className="mock-msg">
                  <span className="mock-avatar a1">M</span>
                  <div>
                    <b>Maya</b>
                    <p>This scene is incredible!</p>
                  </div>
                </div>
                <div className="mock-msg">
                  <span className="mock-avatar a2">A</span>
                  <div>
                    <b>Arif</b>
                    <p>No way 😂 watch this part</p>
                    <span className="mock-chip">😂 2</span>
                  </div>
                </div>
                <div className="mock-msg">
                  <span className="mock-avatar a3">S</span>
                  <div>
                    <b>Sam</b>
                    <p>Synced perfectly on my phone</p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ---------- Create / Join ---------- */}
        <section className="action-grid container">
          <form id="create" className="card action-card create-card" onSubmit={handleCreate} ref={createSectionRef}>
            <div className="card-head">
              <span className="card-icon grad">
                <ClapperIcon size={22} />
              </span>
              <div>
                <h2>Create a room</h2>
                <p>Start a watch party and invite others with one link.</p>
              </div>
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
                placeholder="YouTube, Google Drive, MP4 / HLS link or Drive ID"
                autoComplete="off"
                spellCheck={false}
                disabled={creating}
              />
              <span className="field-hint">
                You can also leave this empty and upload a video from your device after entering the room.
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
                  Create room <ArrowRightIcon size={18} />
                </>
              )}
            </button>

            <div className="source-pills" aria-label="Supported video sources">
              {SOURCE_PILLS.map(({ icon: Icon, label }) => (
                <span className="source-pill" key={label}>
                  <Icon size={14} /> {label}
                </span>
              ))}
            </div>
          </form>

          <form id="join" className="card action-card join-card" onSubmit={handleJoin} ref={joinSectionRef}>
            <div className="card-head">
              <span className="card-icon teal">
                <UsersIcon size={22} />
              </span>
              <div>
                <h2>Join a room</h2>
                <p>Got a room code or an invite link? You're one step away.</p>
              </div>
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
              Join room <ArrowRightIcon size={18} />
            </button>

            <div className="join-note">
              <LockIcon size={16} />
              <span>
                Rooms with a password will ask for it on the next screen. Invite links open the room
                automatically.
              </span>
            </div>
          </form>
        </section>

        {/* ---------- Features ---------- */}
        <section id="features" className="section container">
          <div className="section-head">
            <span className="eyebrow">
              <SparklesIcon size={15} />
              Everything you need
            </span>
            <h2>
              Built for <span className="grad-text">great watch parties</span>
            </h2>
            <p>Simple enough for a casual movie night, powerful enough for a full watch club.</p>
          </div>

          <div className="feature-grid">
            {FEATURES.map(({ icon: Icon, title, text }) => (
              <article className="feature-card card" key={title}>
                <span className="feature-icon">
                  <Icon size={22} />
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
            <span className="eyebrow">
              <ZapGlyph />
              Three easy steps
            </span>
            <h2>How it works</h2>
            <p>From "let's watch something" to pressing play together in under a minute.</p>
          </div>
          <div className="steps">
            {STEPS.map(({ icon: Icon, title, text }, i) => (
              <article className="step-card card" key={title}>
                <span className="step-num">{i + 1}</span>
                <span className="step-icon">
                  <Icon size={22} />
                </span>
                <h3>{title}</h3>
                <p>{text}</p>
              </article>
            ))}
          </div>
        </section>

        {/* ---------- CTA strip ---------- */}
        <section className="container">
          <div className="cta-strip">
            <div>
              <h2>Ready for your next movie night?</h2>
              <p>Create a room in seconds. No sign-ups, no downloads, no fuss.</p>
            </div>
            <button type="button" className="btn primary big" onClick={() => scrollTo(createSectionRef)}>
              <ClapperIcon size={19} />
              Create a room
            </button>
          </div>
        </section>
      </main>

      <footer className="site-footer container">
        <div className="footer-brand">
          <Logo size={30} />
          <span className="brand-name">
            Watch<span>Party</span>
          </span>
        </div>
        <p className="footer-note">
          <ClockIcon size={15} />
          Rooms, chat history and uploads are automatically deleted after 24 hours of inactivity.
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

function ZapGlyph() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
    </svg>
  );
}
