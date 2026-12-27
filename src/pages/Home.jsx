import { useState } from "react";
import { useNavigate } from "react-router-dom";

export default function Home() {
  const navigate = useNavigate();
  const [name, setName] = useState(() => localStorage.getItem("wp-name") || "");
  const [url, setUrl] = useState("");
  const [password, setPassword] = useState("");
  const [joinCode, setJoinCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function saveName() {
    const n = name.trim().slice(0, 30) || "অতিথি";
    try {
      localStorage.setItem("wp-name", n);
    } catch {}
    return n;
  }

  async function handleCreate(e) {
    e.preventDefault();
    if (busy) return;
    setError("");
    setBusy(true);
    const n = saveName();
    try {
      const res = await fetch("/api/rooms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          movieUrl: url.trim() || undefined,
          password: password.trim() || undefined,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) {
        setError(json?.error?.message || "রুম তৈরি করা যায়নি। আবার চেষ্টা করুন।");
        setBusy(false);
        return;
      }
      navigate(`/room/${json.data.code}`, {
        state: { name: n, password: password.trim() || undefined },
      });
    } catch {
      setError("সার্ভারের সাথে সংযোগ করা যায়নি। সার্ভার চালু আছে কিনা দেখুন।");
      setBusy(false);
    }
  }

  function handleJoin(e) {
    e.preventDefault();
    setError("");
    let raw = joinCode.trim();
    const m = raw.match(/\/room\/([A-Za-z0-9]+)/);
    if (m) raw = m[1];
    const code = raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (!code) {
      setError("রুম কোড লিখুন বা ইনভাইট লিংক পেস্ট করুন।");
      return;
    }
    const n = saveName();
    navigate(`/room/${code}`, { state: { name: n } });
  }

  return (
    <div className="home">
      <div className="home-glow" aria-hidden="true" />
      <header className="home-hero">
        <div className="logo-badge">🎬</div>
        <h1>Watch Party</h1>
        <p className="tagline">
          আপনার Google Drive-এর পাবলিক মুভি প্রিয় মানুষদের সাথে <b>একসাথে</b> দেখুন — সিঙ্ক প্লে, পজ, সিক, লাইভ চ্যাট আর
          ইমোজি রিঅ্যাকশনসহ।
        </p>
      </header>

      <div className="home-grid">
        <form className="card create-card" onSubmit={handleCreate}>
          <h2>🚀 নতুন রুম বানান</h2>
          <label>
            আপনার নাম
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="যেমন: রাফি"
              maxLength={30}
              autoComplete="off"
            />
          </label>
          <label>
            মুভির Google Drive লিংক বা ফাইল ID <span className="opt">(পরে-ও দিতে পারবেন)</span>
            <input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://drive.google.com/file/d/FILE_ID/view"
              autoComplete="off"
              spellCheck={false}
            />
          </label>
          <label>
            রুম পাসওয়ার্ড <span className="opt">(ঐচ্ছিক)</span>
            <input
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="খালি রাখলে পাসওয়ার্ড লাগবে না"
              maxLength={60}
              autoComplete="off"
            />
          </label>
          {error && <div className="alert error">⚠️ {error}</div>}
          <button type="submit" className="btn primary big" disabled={busy}>
            {busy ? "রুম তৈরি হচ্ছে…" : "রুম তৈরি করুন"}
          </button>
          <p className="hint">
            💡 মুভি ফাইলটি Drive-এ <b>&ldquo;Anyone with the link&rdquo;</b> শেয়ার করা থাকতে হবে। MP4 ফরম্যাট সবচেয়ে ভালো চলে।
          </p>
        </form>

        <div className="card join-card">
          <h2>🔗 রুমে জয়েন করুন</h2>
          <form onSubmit={handleJoin} className="join-form">
            <label>
              রুম কোড বা ইনভাইট লিংক
              <input
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value)}
                placeholder="যেমন: A7K2M9  (অথবা পুরো ইনভাইট লিংক)"
                autoComplete="off"
                spellCheck={false}
              />
            </label>
            <button type="submit" className="btn secondary big">
              রুমে ঢুকুন →
            </button>
          </form>

          <div className="features">
            <div>
              <span>🔄</span>
              <b>সিঙ্ক প্লেব্যাক</b>
              <small>প্লে, পজ, সিক — সবার একসাথে</small>
            </div>
            <div>
              <span>💬</span>
              <b>লাইভ চ্যাট</b>
              <small>দেখতে দেখতে গল্প আর মজা</small>
            </div>
            <div>
              <span>😍</span>
              <b>ইমোজি রিঅ্যাকশন</b>
              <small>ভিডিওর ওপর ভাসমান রিঅ্যাকশন</small>
            </div>
            <div>
              <span>🔒</span>
              <b>প্রাইভেট রুম</b>
              <small>চাইলে পাসওয়ার্ড লাগান</small>
            </div>
          </div>
        </div>
      </div>

      <footer className="home-foot">
        ⚠️ শুধু নিজের বা শেয়ার করার অনুমতি আছে এমন কনটেন্ট ব্যবহার করুন। এটি কোনো ডাউনলোড/আপলোড সার্ভার নয় — ভিডিও সরাসরি
        Google Drive থেকে স্ট্রিম হয় এবং এটি Google-এর সাথে সম্পর্কিত নয়।
      </footer>
    </div>
  );
}
