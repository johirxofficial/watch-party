import { useCallback, useEffect, useRef, useState } from "react";
import { fmtTime } from "../lib/format.js";

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];

/** সার্ভারের প্লেব্যাক স্টেট থেকে "এখন ভিডিওর কোথায় থাকা উচিত" হিসাব করে */
function targetTime(sync) {
  if (!sync) return 0;
  const base = Number(sync.currentTime) || 0;
  const rate = Number(sync.playbackRate) || 1;
  const elapsed = sync.isPlaying
    ? Math.max(0, (Number(sync.serverTime || Date.now()) - Number(sync.updatedAt || 0)) / 1000)
    : 0;
  return Math.max(0, base + elapsed * rate);
}

export default function Player({ movie, sync, canControl, socket, showToast, reactions }) {
  const videoRef = useRef(null);
  const wrapRef = useRef(null);
  const syncRef = useRef(sync);
  const canControlRef = useRef(canControl);
  const seekTimerRef = useRef(null);
  const seekingRef = useRef(false);
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedPct, setBufferedPct] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [rate, setRate] = useState(1);
  const [waiting, setWaiting] = useState(false);
  const [needGesture, setNeedGesture] = useState(false);
  const [videoError, setVideoError] = useState("");
  const [movieInput, setMovieInput] = useState("");
  const [showMovieForm, setShowMovieForm] = useState(false);
  const [settingMovie, setSettingMovie] = useState(false);

  canControlRef.current = canControl;

  /** সার্ভারের sync স্টেট প্লেয়ারে প্রয়োগ করে (প্লে/পজ/সিক/স্পিড) */
  const applySync = useCallback((s) => {
    const v = videoRef.current;
    if (!v || !s) return;
    syncRef.current = s;
    const target = targetTime(s);
    const newRate = Number(s.playbackRate) || 1;
    if (Math.abs(v.playbackRate - newRate) > 0.001) v.playbackRate = newRate;
    setRate(newRate);
    if (v.readyState < 1) return; // মেটাডেটা এলে onLoadedMetadata আবার apply করবে

    if (s.isPlaying) {
      if (Math.abs(v.currentTime - target) > 0.5) {
        try {
          v.currentTime = target;
        } catch {}
      }
      if (v.paused) {
        setNeedGesture(false);
        const p = v.play();
        if (p && typeof p.catch === "function") p.catch(() => setNeedGesture(true));
      } else {
        setNeedGesture(false);
      }
    } else {
      if (!v.paused) v.pause();
      if (Math.abs(v.currentTime - target) > 0.35) {
        try {
          v.currentTime = target;
        } catch {}
      }
      setNeedGesture(false);
    }
  }, []);

  // সার্ভার থেকে নতুন sync এলে প্রয়োগ করি
  useEffect(() => {
    syncRef.current = sync;
    applySync(sync);
  }, [sync, applySync]);

  // ড্রিফট কারেকশন: প্লে চলাকালীন প্রতি ২ সেকেন্ডে মিলিয়ে নিই
  useEffect(() => {
    const t = setInterval(() => {
      const v = videoRef.current;
      const s = syncRef.current;
      if (!v || !s || !s.isPlaying || v.paused || v.readyState < 2 || seekingRef.current) return;
      const target = targetTime(s);
      if (Math.abs(v.currentTime - target) > 0.7) {
        try {
          v.currentTime = target;
        } catch {}
      }
    }, 2000);
    return () => clearInterval(t);
  }, []);

  // টাইম/প্রোগ্রেস আপডেট (প্রতি ~১০০ms)
  useEffect(() => {
    let raf;
    let last = 0;
    const loop = (ts) => {
      if (ts - last > 100) {
        last = ts;
        const v = videoRef.current;
        if (v && v.readyState >= 1) {
          if (!seekingRef.current) setCurrent(v.currentTime || 0);
          if (Number.isFinite(v.duration) && v.duration > 0) setDuration(v.duration);
          try {
            const b = v.buffered;
            if (b.length && Number.isFinite(v.duration) && v.duration > 0) {
              setBufferedPct(Math.min(100, (b.end(b.length - 1) / v.duration) * 100));
            }
          } catch {}
        }
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [movie?.id]);

  // আনমাউন্টে টাইমার পরিষ্কার
  useEffect(() => {
    return () => {
      if (seekTimerRef.current) clearTimeout(seekTimerRef.current);
    };
  }, []);

  function handleLoadedMetadata() {
    const v = videoRef.current;
    if (!v) return;
    if (Number.isFinite(v.duration)) setDuration(v.duration);
    applySync(syncRef.current);
  }

  function handleTogglePlay() {
    const v = videoRef.current;
    if (!v || !movie) return;
    if (!canControlRef.current) {
      showToast("এখন শুধু হোস্ট প্লে/পজ নিয়ন্ত্রণ করতে পারবেন।");
      return;
    }
    if (v.paused) {
      const p = v.play();
      if (p && typeof p.catch === "function") p.catch(() => setNeedGesture(true));
      socket.emit("player:play", { time: v.currentTime });
    } else {
      v.pause();
      socket.emit("player:pause", { time: v.currentTime });
    }
  }

  function handleGestureClick() {
    const v = videoRef.current;
    if (!v) return;
    const p = v.play();
    if (p && typeof p.then === "function") {
      p.then(() => {
        setNeedGesture(false);
        applySync(syncRef.current);
      }).catch(() => setNeedGesture(true));
    }
  }

  function handleSeekInput(e) {
    const v = videoRef.current;
    if (!v || !movie || !canControlRef.current) return;
    const t = Number(e.target.value);
    seekingRef.current = true;
    try {
      v.currentTime = t;
    } catch {}
    setCurrent(t);
    if (seekTimerRef.current) clearTimeout(seekTimerRef.current);
    seekTimerRef.current = setTimeout(() => {
      seekTimerRef.current = null;
      seekingRef.current = false;
      socket.emit("player:seek", { time: t });
    }, 160);
  }

  function flushSeek() {
    if (!seekingRef.current) return;
    if (seekTimerRef.current) {
      clearTimeout(seekTimerRef.current);
      seekTimerRef.current = null;
    }
    seekingRef.current = false;
    const t = videoRef.current?.currentTime;
    if (typeof t === "number" && Number.isFinite(t)) socket.emit("player:seek", { time: t });
  }

  function handleRateChange(e) {
    const r = Number(e.target.value);
    const v = videoRef.current;
    if (!canControlRef.current) {
      showToast("এখন শুধু হোস্ট স্পিড বদলাতে পারবেন।");
      e.target.value = String(rate);
      return;
    }
    if (v) v.playbackRate = r;
    setRate(r);
    socket.emit("player:rate", { rate: r });
  }

  function handleVolume(e) {
    const val = Number(e.target.value);
    const v = videoRef.current;
    setVolume(val);
    if (v) {
      v.volume = val;
      if (val > 0 && muted) {
        v.muted = false;
        setMuted(false);
      }
    }
  }

  function toggleMute() {
    const v = videoRef.current;
    if (!v) return;
    const m = !muted;
    setMuted(m);
    v.muted = m;
  }

  function toggleFullscreen() {
    const el = wrapRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      document.exitFullscreen?.();
      return;
    }
    if (el.requestFullscreen) el.requestFullscreen().catch(() => {});
    else videoRef.current?.webkitEnterFullscreen?.();
  }

  function handleSyncNow() {
    socket.emit("sync:request");
    showToast("সবার সাথে সিঙ্ক করা হচ্ছে…");
  }

  function handleMovieSubmit(e) {
    e.preventDefault();
    const raw = movieInput.trim();
    if (!raw || settingMovie) return;
    setSettingMovie(true);
    socket.emit("movie:change", { url: raw }, (res) => {
      setSettingMovie(false);
      if (res?.ok) {
        setMovieInput("");
        setShowMovieForm(false);
        showToast("মুভি সেট হয়েছে 🎬");
      } else {
        showToast(res?.error || "মুভি সেট করা যায়নি।");
      }
    });
  }

  function handleRetryVideo() {
    const v = videoRef.current;
    setVideoError("");
    if (v) {
      v.load();
      applySync(syncRef.current);
    }
  }

  // কীবোর্ড শর্টকাট
  useEffect(() => {
    function onKey(e) {
      const tag = (e.target?.tagName || "").toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select" || e.target?.isContentEditable) return;
      const v = videoRef.current;
      if (!v || !movie) return;
      if (e.code === "Space") {
        e.preventDefault();
        handleTogglePlay();
      } else if (e.code === "ArrowRight") {
        e.preventDefault();
        if (!canControlRef.current) return showToast("এখন শুধু হোস্ট সিক করতে পারবেন।");
        const t = Math.min(Number.isFinite(v.duration) ? v.duration : v.currentTime + 5, v.currentTime + 5);
        v.currentTime = t;
        socket.emit("player:seek", { time: t });
      } else if (e.code === "ArrowLeft") {
        e.preventDefault();
        if (!canControlRef.current) return showToast("এখন শুধু হোস্ট সিক করতে পারবেন।");
        const t = Math.max(0, v.currentTime - 5);
        v.currentTime = t;
        socket.emit("player:seek", { time: t });
      } else if (e.key === "f" || e.key === "F") {
        toggleFullscreen();
      } else if (e.key === "m" || e.key === "M") {
        toggleMute();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [movie?.id, muted]);

  const progressPct = duration > 0 ? Math.min(100, (current / duration) * 100) : 0;
  const clampValue = duration > 0 ? Math.min(current, duration) : 0;

  return (
    <div className="player-card">
      {movie && (
        <div className="now-playing">
          <div className="now-thumb">
            {movie.thumbnail ? (
              <img src={movie.thumbnail} alt="" onError={(e) => (e.currentTarget.style.display = "none")} />
            ) : (
              <span>🎬</span>
            )}
          </div>
          <div className="now-meta">
            <div className="now-label">এখন চলছে</div>
            <h2 className="now-title" title={movie.name}>
              {movie.name}
            </h2>
            <div className="now-sub">
              {movie.size_human || "সাইজ অজানা"}
              {movie.extension ? ` · ${String(movie.extension).toUpperCase()}` : ""}
              {movie.is_video === false ? " · ⚠️ এটি ভিডিও ফাইল নয়" : ""}
              {movie.is_google_native ? " · Google ডকুমেন্ট (এক্সপোর্ট হবে)" : ""}
            </div>
          </div>
          {canControl && (
            <button
              type="button"
              className="btn ghost small"
              onClick={() => setShowMovieForm((s) => !s)}
              title="নতুন Drive লিংক দিয়ে মুভি বদলান"
            >
              🎞️ মুভি বদলান
            </button>
          )}
        </div>
      )}

      {canControl && (showMovieForm || !movie) && (
        <form className="movie-form" onSubmit={handleMovieSubmit}>
          <input
            value={movieInput}
            onChange={(e) => setMovieInput(e.target.value)}
            placeholder="Google Drive ভিডিও লিংক বা ফাইল ID পেস্ট করুন"
            disabled={settingMovie}
            autoComplete="off"
            spellCheck={false}
          />
          <button type="submit" className="btn primary" disabled={settingMovie || !movieInput.trim()}>
            {settingMovie ? "খোঁজা হচ্ছে…" : movie ? "সেট করুন" : "মুভি লোড করুন"}
          </button>
        </form>
      )}

      <div className="video-wrap" ref={wrapRef}>
        {movie ? (
          <>
            <video
              ref={videoRef}
              src={`/api/drive/stream?url=${encodeURIComponent(movie.id)}`}
              playsInline
              preload="metadata"
              onClick={handleTogglePlay}
              onLoadedMetadata={handleLoadedMetadata}
              onPlay={() => {
                setPlaying(true);
                setNeedGesture(false);
              }}
              onPause={() => setPlaying(false)}
              onWaiting={() => {
                setWaiting(true);
                socket.emit("user:buffering", { buffering: true });
              }}
              onPlaying={() => {
                setWaiting(false);
                setNeedGesture(false);
                socket.emit("user:buffering", { buffering: false });
              }}
              onCanPlay={() => setWaiting(false)}
              onEnded={() => {
                setPlaying(false);
                if (canControlRef.current) {
                  socket.emit("player:pause", { time: videoRef.current?.duration || 0 });
                }
              }}
              onError={() =>
                setVideoError(
                  "ভিডিওটি লোড করা যায়নি। ফাইলটি পাবলিক কিনা, ফরম্যাট (MP4 সবচেয়ে ভালো) ঠিক আছে কিনা দেখুন, তারপর আবার চেষ্টা করুন।"
                )
              }
            />
            {waiting && !videoError && (
              <div className="spinner-overlay">
                <div className="spinner" />
                <span>বাফার হচ্ছে…</span>
              </div>
            )}
            {needGesture && (
              <button type="button" className="gesture-overlay" onClick={handleGestureClick}>
                <span className="big-play">▶</span>
                <span>ক্লিক করে শুরু করুন</span>
              </button>
            )}
            {videoError && (
              <div className="video-error">
                <div className="video-error-icon">⚠️</div>
                <p>{videoError}</p>
                <button type="button" className="btn small" onClick={handleRetryVideo}>
                  আবার চেষ্টা করুন
                </button>
              </div>
            )}
          </>
        ) : (
          <div className="video-empty">
            <div className="video-empty-icon">🍿</div>
            <h3>এখনো কোনো মুভি সেট হয়নি</h3>
            <p>
              {canControl
                ? "উপরে আপনার Google Drive-এর পাবলিক ভিডিও লিংক বা ফাইল ID বসান।"
                : "হোস্ট মুভি সেট করলে এখানে দেখা যাবে।"}
            </p>
          </div>
        )}

        <div className="reactions-layer" aria-hidden="true">
          {(reactions || []).map((r) => (
            <div key={r.id} className="reaction-float" style={{ left: `${r.left}%` }}>
              <span className="reaction-emoji">{r.emoji}</span>
              <span className="reaction-name" style={{ color: r.color || "#fff" }}>
                {r.name}
              </span>
            </div>
          ))}
        </div>
      </div>

      {movie && (
        <div className="controls">
          <div className="progress-row">
            <span className="time">{fmtTime(current)}</span>
            <div className="seek-wrap">
              <div className="seek-track">
                <div className="seek-buffered" style={{ width: `${bufferedPct}%` }} />
                <div className="seek-played" style={{ width: `${progressPct}%` }} />
              </div>
              <input
                className="seek-input"
                type="range"
                min={0}
                max={duration || 0}
                step={0.1}
                value={clampValue}
                onChange={handleSeekInput}
                onPointerUp={flushSeek}
                onTouchEnd={flushSeek}
                onKeyUp={flushSeek}
                disabled={!canControl || !duration}
                aria-label="ভিডিওর সময়"
              />
            </div>
            <span className="time">{fmtTime(duration)}</span>
          </div>

          <div className="controls-row">
            <button
              type="button"
              className="icon-btn play-btn"
              onClick={handleTogglePlay}
              disabled={!canControl}
              title={canControl ? (playing ? "পজ (Space)" : "প্লে (Space)") : "শুধু হোস্ট নিয়ন্ত্রণ করতে পারবেন"}
            >
              {playing ? "⏸" : "▶"}
            </button>

            <div className="volume-group">
              <button type="button" className="icon-btn" onClick={toggleMute} title="মিউট (M)">
                {muted || volume === 0 ? "🔇" : volume < 0.5 ? "🔉" : "🔊"}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={muted ? 0 : volume}
                onChange={handleVolume}
                aria-label="ভলিউম"
              />
            </div>

            <span className="live-state">
              {playing ? (waiting ? "⏳ বাফার হচ্ছে…" : "▶ চলছে") : "⏸ থামানো"}
              {!canControl ? " · 👀 শুধু দেখছেন" : ""}
            </span>

            <div className="spacer" />

            <label className="speed-label">
              স্পিড{" "}
              <select value={rate} onChange={handleRateChange} disabled={!canControl}>
                {SPEEDS.map((s) => (
                  <option key={s} value={s}>
                    {s}x
                  </option>
                ))}
              </select>
            </label>

            <button type="button" className="btn ghost small" onClick={handleSyncNow} title="সবার সাথে টাইম মিলিয়ে নিন">
              🔄 Sync now
            </button>
            <button type="button" className="icon-btn" onClick={toggleFullscreen} title="ফুলস্ক্রিন (F)">
              ⛶
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
