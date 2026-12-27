import { useCallback, useEffect, useRef, useState } from "react";
import Hls from "hls.js";
import { fmtTime, sourceLabel } from "../lib/format.js";
import {
  PlayIcon,
  PauseIcon,
  VolumeIcon,
  VolumeLowIcon,
  VolumeMuteIcon,
  MaximizeIcon,
  MinimizeIcon,
  SyncIcon,
  CaptionsIcon,
  PipIcon,
  ChevronDownIcon,
  FilmIcon,
  ClapperIcon,
  LinkIcon,
  UploadIcon,
  YoutubeIcon,
  DriveIcon,
  GlobeIcon,
  LockIcon,
  AlertTriangleIcon,
  Spinner,
} from "./Icons.jsx";

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

/* ------------------------------------------------------------------ */
/* Sync math                                                           */
/* ------------------------------------------------------------------ */

/** Where the video should be right now, given a server sync payload. */
function targetTime(s, now = Date.now()) {
  if (!s) return 0;
  const base = Number(s.currentTime) || 0;
  const rate = Number(s.playbackRate) || 1;
  if (!s.isPlaying) return Math.max(0, base);
  // server-side elapsed (time between the action and the emit) + time since we received it
  const serverElapsed = Math.max(0, (Number(s.serverTime || 0) - Number(s.updatedAt || 0)) / 1000);
  const localElapsed = Math.max(0, (now - (Number(s._receivedAt) || now)) / 1000);
  return Math.max(0, base + (serverElapsed + localElapsed) * rate);
}

function clampRate(r, max = 4) {
  const n = Number(r);
  if (!Number.isFinite(n) || n <= 0) return 1;
  return Math.min(max, Math.max(0.25, n));
}

/* ------------------------------------------------------------------ */
/* YouTube IFrame API loader                                           */
/* ------------------------------------------------------------------ */

let ytApiPromise = null;
function loadYouTubeApi() {
  if (typeof window === "undefined") return Promise.reject(new Error("no window"));
  if (window.YT && typeof window.YT.Player === "function") return Promise.resolve(window.YT);
  if (ytApiPromise) return ytApiPromise;
  ytApiPromise = new Promise((resolve, reject) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (typeof prev === "function") {
        try {
          prev();
        } catch {}
      }
      if (window.YT && typeof window.YT.Player === "function") resolve(window.YT);
      else reject(new Error("YouTube API did not initialise"));
    };
    const script = document.createElement("script");
    script.src = "https://www.youtube.com/iframe_api";
    script.async = true;
    script.onerror = () => reject(new Error("Could not load the YouTube player"));
    document.head.appendChild(script);
    setTimeout(() => {
      if (window.YT && typeof window.YT.Player === "function") resolve(window.YT);
      else reject(new Error("YouTube player timed out"));
    }, 15000);
  });
  return ytApiPromise;
}

function ytErrorMessage(code) {
  switch (Number(code)) {
    case 2:
      return "That YouTube link looks invalid. Double-check the URL and try again.";
    case 5:
      return "This YouTube video can't be played in an embedded player.";
    case 100:
      return "YouTube video not found, or it has been made private.";
    case 101:
    case 150:
      return "The owner of this YouTube video doesn't allow it to be embedded on other sites.";
    default:
      return "Couldn't play this YouTube video. Check the link and try again.";
  }
}

function loadPrefNumber(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null || raw === "") return fallback;
    const v = Number(raw);
    return Number.isFinite(v) ? v : fallback;
  } catch {
    return fallback;
  }
}

/* ------------------------------------------------------------------ */
/* Player component                                                    */
/* ------------------------------------------------------------------ */

export default function Player({
  movie,
  sync,
  canControl,
  socket,
  showToast,
  reactions,
  subtitles,
  onOpenPicker,
}) {
  const isYouTube = movie?.kind === "youtube";
  const videoSrc =
    movie && !isYouTube
      ? movie.kind === "drive"
        ? `/api/drive/stream?url=${encodeURIComponent(movie.id)}`
        : movie.url || ""
      : "";

  const videoRef = useRef(null);
  const stageRef = useRef(null);
  const ytHostRef = useRef(null);
  const ytRef = useRef(null);
  const ytReadyRef = useRef(false);
  const ytStateRef = useRef(-1);
  const ytDurationRef = useRef(0);
  const ytSuppressUntilRef = useRef(0);
  const ytGestureTimerRef = useRef(null);
  const ytLastEmitRef = useRef(null); // { time, at, rate } — expected timeline for native-seek detection

  const syncRef = useRef(null);
  const canControlRef = useRef(canControl);
  canControlRef.current = canControl;

  const seekingRef = useRef(false);
  const pendingSeekRef = useRef(0);
  const seekTimerRef = useRef(null);
  const bufferingRef = useRef(false);

  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedPct, setBufferedPct] = useState(0);
  const [volume, setVolume] = useState(() => Math.min(1, Math.max(0, loadPrefNumber("wp-volume", 1))));
  const [muted, setMuted] = useState(() => {
    try {
      return localStorage.getItem("wp-muted") === "1";
    } catch {
      return false;
    }
  });
  const [rate, setRate] = useState(1);
  const rateRef = useRef(1);
  rateRef.current = rate;

  const [waiting, setWaiting] = useState(false);
  const [needGesture, setNeedGesture] = useState(false);
  const [videoError, setVideoError] = useState("");
  const [ytReady, setYtReady] = useState(false);
  const [ytNonce, setYtNonce] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const [activeSub, setActiveSub] = useState(-1);
  const activeSubRef = useRef(-1);
  activeSubRef.current = activeSub;
  const prevSubCountRef = useRef(0);

  /* ---------------- helpers ---------------- */

  const emitBuffering = useCallback(
    (value) => {
      if (bufferingRef.current === value) return;
      bufferingRef.current = value;
      socket.emit("user:buffering", { buffering: value });
    },
    [socket]
  );

  const lockToast = useCallback(() => {
    showToast("Only the host can control playback while host-only mode is on.");
  }, [showToast]);

  const updateYtLastEmit = useCallback((time) => {
    const yt = ytRef.current;
    ytLastEmitRef.current = {
      time: Number.isFinite(time) ? time : yt?.getCurrentTime?.() || 0,
      at: Date.now(),
      rate: Number(yt?.getPlaybackRate?.()) || rateRef.current || 1,
    };
  }, []);

  const armYtGestureCheck = useCallback(() => {
    clearTimeout(ytGestureTimerRef.current);
    ytGestureTimerRef.current = setTimeout(() => {
      const yt = ytRef.current;
      const s = syncRef.current;
      if (!yt || !s?.isPlaying) return;
      let st = -1;
      try {
        st = yt.getPlayerState?.();
      } catch {}
      if (st !== 1 && st !== 3) setNeedGesture(true);
    }, 1900);
  }, []);

  /* ---------------- applying server sync ---------------- */

  const applyYouTubeSync = useCallback(
    (s) => {
      const yt = ytRef.current;
      if (!yt || !ytReadyRef.current || !s) return;
      const target = targetTime(s, Date.now());
      const newRate = clampRate(s.playbackRate, 2);
      try {
        if (Math.abs((Number(yt.getPlaybackRate?.()) || 1) - newRate) > 0.01) yt.setPlaybackRate(newRate);
      } catch {}
      setRate((prev) => (Math.abs(prev - newRate) > 0.001 ? newRate : prev));

      let state = -1;
      let cur = 0;
      try {
        state = yt.getPlayerState?.() ?? -1;
        cur = Number(yt.getCurrentTime?.()) || 0;
      } catch {}
      const playingNow = state === 1 || state === 3;

      if (s.isPlaying) {
        if (Math.abs(cur - target) > 0.8) {
          try {
            yt.seekTo(target, true);
          } catch {}
        }
        setNeedGesture(false);
        if (!playingNow) {
          ytSuppressUntilRef.current = Date.now() + 1500;
          try {
            yt.playVideo();
          } catch {}
          armYtGestureCheck();
        }
        ytLastEmitRef.current = { time: target, at: Date.now(), rate: newRate };
      } else {
        if (Math.abs(cur - target) > 0.5) {
          try {
            yt.seekTo(target, true);
          } catch {}
        }
        clearTimeout(ytGestureTimerRef.current);
        setNeedGesture(false);
        if (playingNow) {
          ytSuppressUntilRef.current = Date.now() + 1500;
          try {
            yt.pauseVideo();
          } catch {}
        }
        ytLastEmitRef.current = { time: target, at: Date.now(), rate: newRate };
      }
    },
    [armYtGestureCheck]
  );

  const applyNativeSync = useCallback((s) => {
    const v = videoRef.current;
    if (!v || !s) return;
    const target = targetTime(s, Date.now());
    const newRate = clampRate(s.playbackRate, 4);
    try {
      if (Math.abs(v.playbackRate - newRate) > 0.001) v.playbackRate = newRate;
    } catch {}
    setRate((prev) => (Math.abs(prev - newRate) > 0.001 ? newRate : prev));
    if (v.readyState < 1) return; // metadata not ready yet — onLoadedMetadata will apply again

    if (s.isPlaying) {
      if (Math.abs(v.currentTime - target) > 0.5) {
        try {
          v.currentTime = target;
        } catch {}
      }
      if (v.paused) {
        const p = v.play();
        if (p && typeof p.catch === "function") {
          p.catch(() => {
            // Only ask for a click if playback should still be running
            if (syncRef.current?.isPlaying && videoRef.current?.paused) setNeedGesture(true);
          });
        }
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

  const applySync = useCallback(
    (s) => {
      if (!s) return;
      if (isYouTube) applyYouTubeSync(s);
      else applyNativeSync(s);
    },
    [isYouTube, applyYouTubeSync, applyNativeSync]
  );
  const applySyncRef = useRef(applySync);
  applySyncRef.current = applySync;

  // New server sync payload arrived
  useEffect(() => {
    if (!sync) return;
    syncRef.current = { ...sync, _receivedAt: Date.now() };
    applySyncRef.current(syncRef.current);
  }, [sync]);

  /* ---------------- native video: source & HLS ---------------- */

  useEffect(() => {
    if (isYouTube || !movie) return;
    const v = videoRef.current;
    if (!v) return;

    setVideoError("");
    setPlaying(false);
    setCurrent(0);
    setDuration(0);
    setBufferedPct(0);
    setNeedGesture(false);
    setWaiting(true);

    let hls = null;
    let networkRetries = 0;
    const isM3u8 = /\.m3u8(\?|#|$)/i.test(videoSrc);

    if (isM3u8 && !v.canPlayType("application/vnd.apple.mpegurl") && Hls.isSupported()) {
      hls = new Hls({ enableWorker: true, backBufferLength: 60 });
      hls.loadSource(videoSrc);
      hls.attachMedia(v);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        setWaiting(false);
        applySyncRef.current(syncRef.current);
      });
      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (!data?.fatal || !hls) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && networkRetries < 2) {
          networkRetries += 1;
          setTimeout(() => {
            try {
              hls.startLoad();
            } catch {}
          }, 800 * networkRetries);
          return;
        }
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          try {
            hls.recoverMediaError();
            return;
          } catch {}
        }
        setVideoError(
          "Couldn't play this HLS stream. Make sure the stream is live, reachable, and allows cross-origin (CORS) requests."
        );
        setWaiting(false);
      });
    } else {
      v.src = videoSrc;
      v.load();
    }

    return () => {
      if (hls) {
        try {
          hls.destroy();
        } catch {}
      }
    };
  }, [movie?.id, videoSrc, isYouTube, ytNonce]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------------- YouTube: create player ---------------- */

  useEffect(() => {
    if (!isYouTube || !movie?.id) return;
    const host = ytHostRef.current;
    if (!host) return;

    let cancelled = false;
    let player = null;
    ytReadyRef.current = false;
    ytRef.current = null;
    ytStateRef.current = -1;
    ytDurationRef.current = 0;
    setYtReady(false);
    setPlaying(false);
    setCurrent(0);
    setDuration(0);
    setVideoError("");
    setNeedGesture(false);
    setWaiting(true);

    host.innerHTML = "";
    const inner = document.createElement("div");
    host.appendChild(inner);

    const onStateChange = (e) => {
      if (cancelled) return;
      const state = e.data;
      const prev = ytStateRef.current;
      ytStateRef.current = state;
      const yt = ytRef.current;

      if (state === 1) {
        // playing
        clearTimeout(ytGestureTimerRef.current);
        setPlaying(true);
        setWaiting(false);
        setNeedGesture(false);
        emitBuffering(false);
        const suppressed = Date.now() < ytSuppressUntilRef.current;
        if (!suppressed && prev !== 1 && prev !== 3) {
          if (canControlRef.current) {
            updateYtLastEmit();
            socket.emit("player:play", { time: yt?.getCurrentTime?.() || 0 });
          } else {
            // Non-host tried to play inside host-only mode: put it back
            ytSuppressUntilRef.current = Date.now() + 1200;
            try {
              yt?.pauseVideo?.();
            } catch {}
            lockToast();
          }
        }
      } else if (state === 2) {
        // paused
        setPlaying(false);
        setWaiting(false);
        emitBuffering(false);
        const suppressed = Date.now() < ytSuppressUntilRef.current;
        if (!suppressed && prev === 1) {
          if (canControlRef.current) {
            updateYtLastEmit();
            socket.emit("player:pause", { time: yt?.getCurrentTime?.() || 0 });
          } else {
            ytSuppressUntilRef.current = Date.now() + 1200;
            try {
              yt?.playVideo?.();
            } catch {}
            lockToast();
          }
        }
      } else if (state === 3) {
        // buffering
        setWaiting(true);
        emitBuffering(true);
      } else if (state === 0) {
        // ended
        setPlaying(false);
        emitBuffering(false);
        if (canControlRef.current) {
          ytSuppressUntilRef.current = Date.now() + 1000;
          const endTime = ytDurationRef.current || yt?.getDuration?.() || 0;
          socket.emit("player:pause", { time: endTime });
        }
      } else if (state === 5) {
        setWaiting(false);
      }
    };

    loadYouTubeApi()
      .then((YT) => {
        if (cancelled) return;
        ytSuppressUntilRef.current = Date.now() + 700; // ignore startup state noise
        player = new YT.Player(inner, {
          videoId: movie.id,
          playerVars: {
            autoplay: 0,
            controls: 1,
            rel: 0,
            modestbranding: 1,
            playsinline: 1,
            enablejsapi: 1,
            iv_load_policy: 3,
            origin: window.location.origin,
          },
          events: {
            onReady: () => {
              if (cancelled) return;
              ytRef.current = player;
              ytReadyRef.current = true;
              ytStateRef.current = player.getPlayerState?.() ?? -1;
              const d = Number(player.getDuration?.()) || 0;
              ytDurationRef.current = d;
              if (d > 0) setDuration(d);
              setYtReady(true);
              setWaiting(false);
              try {
                player.setVolume(Math.round(volume * 100));
                if (muted) player.mute();
              } catch {}
              applySyncRef.current(syncRef.current);
            },
            onStateChange,
            onError: (e) => {
              if (cancelled) return;
              setVideoError(ytErrorMessage(e.data));
              setWaiting(false);
              setPlaying(false);
            },
          },
        });
      })
      .catch(() => {
        if (cancelled) return;
        setVideoError(
          "Couldn't load the YouTube player. Check your internet connection, then press Retry."
        );
        setWaiting(false);
      });

    return () => {
      cancelled = true;
      clearTimeout(ytGestureTimerRef.current);
      ytReadyRef.current = false;
      ytRef.current = null;
      setYtReady(false);
      try {
        player?.destroy?.();
      } catch {}
      try {
        host.innerHTML = "";
      } catch {}
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isYouTube, movie?.id, ytNonce]);

  /* ---------------- volume ---------------- */

  useEffect(() => {
    if (isYouTube) {
      const yt = ytRef.current;
      if (yt && ytReadyRef.current) {
        try {
          yt.setVolume(Math.round(volume * 100));
          if (muted) yt.mute();
          else yt.unMute();
        } catch {}
      }
    } else {
      const v = videoRef.current;
      if (v) {
        try {
          v.volume = volume;
          v.muted = muted;
        } catch {}
      }
    }
  }, [volume, muted, isYouTube, ytReady]);

  useEffect(() => {
    try {
      localStorage.setItem("wp-volume", String(volume));
      localStorage.setItem("wp-muted", muted ? "1" : "0");
    } catch {}
  }, [volume, muted]);

  /* ---------------- periodic drift correction ---------------- */

  useEffect(() => {
    const t = setInterval(() => {
      const s = syncRef.current;
      if (!s || !s.isPlaying) return;
      const target = targetTime(s, Date.now());
      if (isYouTube) {
        const yt = ytRef.current;
        if (!yt || !ytReadyRef.current) return;
        if (Date.now() < ytSuppressUntilRef.current) return;
        let state = -1;
        let cur = 0;
        try {
          state = yt.getPlayerState?.() ?? -1;
          cur = Number(yt.getCurrentTime?.()) || 0;
        } catch {}
        if (state !== 1) {
          if (state === 5 || state === -1) {
            // stalled / cued — nudge it back
            ytSuppressUntilRef.current = Date.now() + 1500;
            try {
              yt.seekTo(target, true);
              yt.playVideo();
            } catch {}
            armYtGestureCheck();
          }
          return;
        }
        if (Math.abs(cur - target) > 1.2) {
          try {
            yt.seekTo(target, true);
          } catch {}
          ytLastEmitRef.current = { time: target, at: Date.now(), rate: clampRate(s.playbackRate, 2) };
        }
      } else {
        const v = videoRef.current;
        if (!v || v.paused || v.readyState < 2 || seekingRef.current) return;
        if (Math.abs(v.currentTime - target) > 0.75) {
          try {
            v.currentTime = target;
          } catch {}
        }
      }
    }, 2000);
    return () => clearInterval(t);
  }, [isYouTube, armYtGestureCheck]);

  /* ---------------- YouTube: detect seeks made inside the iframe ---------------- */

  useEffect(() => {
    if (!isYouTube) return;
    const t = setInterval(() => {
      const yt = ytRef.current;
      const s = syncRef.current;
      const last = ytLastEmitRef.current;
      if (!yt || !ytReadyRef.current || !last || !s?.isPlaying) return;
      if (Date.now() < ytSuppressUntilRef.current) return;
      if (yt.getPlayerState?.() !== 1) return;
      const cur = Number(yt.getCurrentTime?.()) || 0;
      const expected = last.time + ((Date.now() - last.at) / 1000) * (last.rate || 1);
      if (Math.abs(cur - expected) > 2.5) {
        ytLastEmitRef.current = { time: cur, at: Date.now(), rate: Number(yt.getPlaybackRate?.()) || 1 };
        if (canControlRef.current) socket.emit("player:seek", { time: cur });
      }
    }, 1000);
    return () => clearInterval(t);
  }, [isYouTube, socket]);

  /* ---------------- UI time ticker ---------------- */

  useEffect(() => {
    let raf;
    let last = 0;
    const loop = (ts) => {
      if (ts - last > 150) {
        last = ts;
        if (isYouTube) {
          const yt = ytRef.current;
          if (yt && ytReadyRef.current) {
            try {
              const cur = Number(yt.getCurrentTime?.());
              if (Number.isFinite(cur) && !seekingRef.current) setCurrent(cur);
              const d = Number(yt.getDuration?.());
              if (Number.isFinite(d) && d > 0) {
                ytDurationRef.current = d;
                setDuration(d);
              }
            } catch {}
          }
        } else {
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
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [isYouTube, movie?.id, ytNonce]);

  /* ---------------- subtitles (native video) ---------------- */

  useEffect(() => {
    const count = subtitles?.length || 0;
    const prev = prevSubCountRef.current;
    prevSubCountRef.current = count;
    if (count > prev && activeSubRef.current === -1) setActiveSub(0);
    else if (activeSubRef.current >= count) setActiveSub(count ? 0 : -1);
  }, [subtitles]);

  useEffect(() => {
    if (isYouTube) return;
    const v = videoRef.current;
    if (!v) return;
    [...v.querySelectorAll("track")].forEach((t) => t.remove());
    if (!subtitles?.length) return;
    subtitles.forEach((sub, i) => {
      const track = document.createElement("track");
      track.kind = "subtitles";
      track.label = sub.name || `Subtitle ${i + 1}`;
      track.srclang = "en";
      track.src = sub.url;
      if (i === activeSubRef.current) track.default = true;
      v.appendChild(track);
    });
    [...v.querySelectorAll("track")].forEach((t, i) => {
      try {
        t.track.mode = i === activeSubRef.current ? "showing" : "disabled";
      } catch {}
    });
  }, [subtitles, isYouTube, movie?.id, ytNonce]);

  useEffect(() => {
    if (isYouTube) return;
    const v = videoRef.current;
    if (!v) return;
    [...v.querySelectorAll("track")].forEach((t, i) => {
      try {
        t.track.mode = i === activeSub ? "showing" : "disabled";
      } catch {}
    });
  }, [activeSub, isYouTube, subtitles]);

  /* ---------------- fullscreen state ---------------- */

  useEffect(() => {
    const onChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  /* ---------------- cleanup on unmount ---------------- */

  useEffect(() => {
    return () => {
      if (seekTimerRef.current) clearTimeout(seekTimerRef.current);
      clearTimeout(ytGestureTimerRef.current);
    };
  }, []);

  /* ---------------- actions ---------------- */

  function handleTogglePlay() {
    if (!movie) return;
    if (!canControlRef.current) {
      lockToast();
      return;
    }
    if (isYouTube) {
      const yt = ytRef.current;
      if (!yt || !ytReadyRef.current) return;
      let state = -1;
      try {
        state = yt.getPlayerState?.() ?? -1;
      } catch {}
      ytSuppressUntilRef.current = Date.now() + 1000;
      if (state === 1 || state === 3) {
        try {
          yt.pauseVideo();
        } catch {}
        updateYtLastEmit();
        socket.emit("player:pause", { time: yt.getCurrentTime?.() || 0 });
      } else {
        try {
          yt.playVideo();
        } catch {}
        updateYtLastEmit();
        socket.emit("player:play", { time: yt.getCurrentTime?.() || 0 });
      }
      return;
    }
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      const p = v.play();
      if (p && typeof p.catch === "function") {
        p.catch(() => setNeedGesture(true));
      }
      socket.emit("player:play", { time: v.currentTime });
    } else {
      v.pause();
      socket.emit("player:pause", { time: v.currentTime });
    }
  }

  function handleGestureClick() {
    setNeedGesture(false);
    if (isYouTube) {
      const yt = ytRef.current;
      if (!yt) return;
      ytSuppressUntilRef.current = Date.now() + 1500;
      try {
        yt.playVideo();
      } catch {}
      applySyncRef.current(syncRef.current);
      return;
    }
    const v = videoRef.current;
    if (!v) return;
    const p = v.play();
    if (p && typeof p.then === "function") {
      p.then(() => applySyncRef.current(syncRef.current)).catch(() => setNeedGesture(true));
    } else {
      applySyncRef.current(syncRef.current);
    }
  }

  function finishSeek() {
    if (!seekingRef.current) return;
    const t = pendingSeekRef.current;
    if (seekTimerRef.current) {
      clearTimeout(seekTimerRef.current);
      seekTimerRef.current = null;
    }
    seekingRef.current = false;
    if (!movie || !canControlRef.current) return;
    if (isYouTube) {
      const yt = ytRef.current;
      if (yt) {
        ytSuppressUntilRef.current = Date.now() + 800;
        try {
          yt.seekTo(t, true);
        } catch {}
        ytLastEmitRef.current = { time: t, at: Date.now(), rate: rateRef.current };
      }
    } else if (videoRef.current) {
      try {
        videoRef.current.currentTime = t;
      } catch {}
    }
    socket.emit("player:seek", { time: t });
  }

  function handleSeekInput(e) {
    if (!movie) return;
    if (!canControlRef.current) {
      lockToast();
      return;
    }
    const t = Number(e.target.value);
    if (!Number.isFinite(t)) return;
    seekingRef.current = true;
    pendingSeekRef.current = t;
    setCurrent(t);
    if (!isYouTube && videoRef.current) {
      try {
        videoRef.current.currentTime = t;
      } catch {}
    }
    if (seekTimerRef.current) clearTimeout(seekTimerRef.current);
    seekTimerRef.current = setTimeout(finishSeek, 170);
  }

  function seekBy(delta) {
    if (!movie) return;
    if (!canControlRef.current) {
      lockToast();
      return;
    }
    const maxDur = isYouTube
      ? ytDurationRef.current || duration || 0
      : Number.isFinite(videoRef.current?.duration)
        ? videoRef.current.duration
        : 0;
    const cur = isYouTube
      ? Number(ytRef.current?.getCurrentTime?.()) || current
      : Number(videoRef.current?.currentTime) || current;
    let next = cur + delta;
    if (maxDur > 0) next = Math.min(maxDur, next);
    next = Math.max(0, next);
    if (isYouTube) {
      const yt = ytRef.current;
      if (!yt) return;
      try {
        yt.seekTo(next, true);
      } catch {}
      ytLastEmitRef.current = { time: next, at: Date.now(), rate: rateRef.current };
    } else if (videoRef.current) {
      try {
        videoRef.current.currentTime = next;
      } catch {}
    }
    setCurrent(next);
    socket.emit("player:seek", { time: next });
  }

  function handleRateChange(e) {
    const r = Number(e.target.value);
    if (!canControlRef.current) {
      e.target.value = String(rate);
      lockToast();
      return;
    }
    const clamped = isYouTube ? clampRate(r, 2) : clampRate(r, 4);
    setRate(clamped);
    rateRef.current = clamped;
    if (isYouTube) {
      const yt = ytRef.current;
      if (yt) {
        try {
          yt.setPlaybackRate(clamped);
        } catch {}
        updateYtLastEmit();
      }
    } else if (videoRef.current) {
      try {
        videoRef.current.playbackRate = clamped;
      } catch {}
    }
    socket.emit("player:rate", { rate: clamped });
  }

  function handleVolume(e) {
    const val = Math.min(1, Math.max(0, Number(e.target.value)));
    setVolume(val);
    if (val > 0 && muted) setMuted(false);
  }

  function toggleMute() {
    setMuted((m) => !m);
  }

  function toggleFullscreen() {
    const el = stageRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
      return;
    }
    if (el.requestFullscreen) {
      el.requestFullscreen().catch(() => {});
    } else if (videoRef.current?.webkitEnterFullscreen) {
      videoRef.current.webkitEnterFullscreen();
    }
  }

  async function togglePip() {
    const v = videoRef.current;
    if (!v || !document.pictureInPictureEnabled) return;
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else await v.requestPictureInPicture();
    } catch {}
  }

  function handleSyncNow() {
    if (!movie) return;
    socket.emit("sync:request");
    showToast("Syncing everyone to the same moment…");
  }

  function cycleSubtitles() {
    const count = subtitles?.length || 0;
    if (!count) return;
    if (isYouTube) {
      showToast("For YouTube videos, use YouTube's own CC button. Custom subtitle files work with uploads, Drive and direct links.");
      return;
    }
    setActiveSub((prev) => (prev + 1 >= count ? -1 : prev + 1));
  }

  function handleRetryVideo() {
    setVideoError("");
    if (isYouTube) {
      setYtNonce((n) => n + 1);
      return;
    }
    const v = videoRef.current;
    if (v) {
      setWaiting(true);
      try {
        v.load();
      } catch {}
      applySyncRef.current(syncRef.current);
    }
  }

  /* ---------------- keyboard shortcuts ---------------- */

  const actionsRef = useRef({});
  actionsRef.current = { handleTogglePlay, seekBy, toggleFullscreen, toggleMute };

  useEffect(() => {
    function onKey(e) {
      if (!movie) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const el = e.target;
      const tag = (el?.tagName || "").toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select" || tag === "button" || tag === "a" || el?.isContentEditable) {
        return;
      }
      const a = actionsRef.current;
      if (e.code === "Space" || e.key === "k" || e.key === "K") {
        e.preventDefault();
        a.handleTogglePlay();
      } else if (e.code === "ArrowRight") {
        e.preventDefault();
        a.seekBy(5);
      } else if (e.code === "ArrowLeft") {
        e.preventDefault();
        a.seekBy(-5);
      } else if (e.key === "f" || e.key === "F") {
        a.toggleFullscreen();
      } else if (e.key === "m" || e.key === "M") {
        a.toggleMute();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [movie?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------------- derived values ---------------- */

  const isLive = Boolean(movie) && (!Number.isFinite(duration) || duration === 0) && !videoError && playing;
  const seekMax = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const progressPct = seekMax > 0 ? Math.min(100, Math.max(0, (current / seekMax) * 100)) : 0;
  const clampValue = seekMax > 0 ? Math.min(Math.max(current, 0), seekMax) : 0;
  const subCount = subtitles?.length || 0;
  const activeSubName = activeSub >= 0 && subtitles?.[activeSub] ? subtitles[activeSub].name : "";
  const canPip = !isYouTube && typeof document !== "undefined" && Boolean(document.pictureInPictureEnabled);

  const SourceIcon = movie?.kind === "youtube" ? YoutubeIcon : movie?.kind === "drive" ? DriveIcon : movie?.kind === "upload" ? UploadIcon : movie?.kind === "url" && movie.is_stream ? GlobeIcon : LinkIcon;

  /* ---------------- render ---------------- */

  const reactionsLayer = (
    <div className="reactions-layer" aria-hidden="true">
      {(reactions || []).map((r) => (
        <div key={r.id} className="reaction-float" style={{ left: `${r.left ?? 50}%` }}>
          <span className="reaction-emoji">{r.emoji}</span>
          <span className="reaction-name" style={{ color: r.color || "#fff" }}>
            {r.name}
          </span>
        </div>
      ))}
    </div>
  );

  return (
    <section className="player-card card" aria-label="Video player">
      {movie && (
        <div className="player-topbar">
          <div className="now-thumb">
            {movie.thumbnail ? (
              <img
                src={movie.thumbnail}
                alt=""
                onError={(e) => {
                  e.currentTarget.style.display = "none";
                  e.currentTarget.parentElement?.classList.add("no-thumb");
                }}
              />
            ) : null}
            <span className="now-thumb-fallback">
              <FilmIcon size={20} />
            </span>
          </div>
          <div className="now-meta">
            <span className="now-eyebrow">Now playing</span>
            <h2 className="now-title" title={movie.name}>
              {movie.name}
            </h2>
            <div className="now-sub">
              <span className={`source-badge kind-${movie.kind || "url"}`}>
                <SourceIcon size={13} /> {sourceLabel(movie)}
              </span>
              {movie.author && <span className="now-dot">{movie.author}</span>}
              {movie.size_human && <span className="now-dot">{movie.size_human}</span>}
              {movie.extension && <span className="now-dot">{String(movie.extension).toUpperCase()}</span>}
            </div>
          </div>
          {canControl && (
            <div className="now-actions">
              <button type="button" className="btn ghost small" onClick={() => onOpenPicker?.("link")}>
                <ClapperIcon size={16} />
                <span className="hide-xs">Change video</span>
              </button>
            </div>
          )}
        </div>
      )}

      {!movie ? (
        <div className="player-empty">
          <div className="empty-art">
            <span className="empty-art-ring ring-1" />
            <span className="empty-art-ring ring-2" />
            <span className="empty-art-icon">
              <FilmIcon size={34} />
            </span>
          </div>
          <h3>No video yet</h3>
          <p>
            {canControl
              ? "Paste a YouTube, Google Drive, MP4 or HLS link — or upload a video from your device."
              : "Waiting for the host to add a video. It will appear here automatically."}
          </p>
          {canControl ? (
            <div className="empty-actions">
              <button type="button" className="btn primary" onClick={() => onOpenPicker?.("link")}>
                <LinkIcon size={17} /> Paste a link
              </button>
              <button type="button" className="btn ghost" onClick={() => onOpenPicker?.("upload")}>
                <UploadIcon size={17} /> Upload a video
              </button>
            </div>
          ) : (
            <span className="waiting-pill">
              <Spinner size={15} /> Waiting for the host
            </span>
          )}
          {/* floating reactions also work before a video has been added */}
          {reactionsLayer}
        </div>
      ) : (
        <div className="video-stage" ref={stageRef}>
          <div className="video-wrap">
            {isYouTube ? (
              <div className="yt-host" ref={ytHostRef} />
            ) : (
              <video
                ref={videoRef}
                className="video-el"
                playsInline
                preload="metadata"
                onClick={handleTogglePlay}
                onDoubleClick={toggleFullscreen}
                onLoadedMetadata={() => {
                  const v = videoRef.current;
                  if (v && Number.isFinite(v.duration) && v.duration > 0) setDuration(v.duration);
                  setWaiting(false);
                  applySyncRef.current(syncRef.current);
                }}
                onDurationChange={() => {
                  const v = videoRef.current;
                  if (v && Number.isFinite(v.duration) && v.duration > 0) setDuration(v.duration);
                }}
                onPlay={() => {
                  setPlaying(true);
                  setNeedGesture(false);
                }}
                onPause={() => {
                  setPlaying(false);
                  emitBuffering(false);
                }}
                onWaiting={() => {
                  setWaiting(true);
                  emitBuffering(true);
                }}
                onPlaying={() => {
                  setWaiting(false);
                  setNeedGesture(false);
                  emitBuffering(false);
                }}
                onCanPlay={() => setWaiting(false)}
                onEnded={() => {
                  setPlaying(false);
                  emitBuffering(false);
                  if (canControlRef.current) {
                    const endTime = videoRef.current?.duration || duration || 0;
                    socket.emit("player:pause", { time: Number.isFinite(endTime) ? endTime : 0 });
                  }
                }}
                onError={() => {
                  if (!videoSrc) return;
                  setWaiting(false);
                  setPlaying(false);
                  setVideoError(
                    movie?.kind === "drive"
                      ? "This Google Drive video couldn't be loaded. Make sure the file is shared with 'Anyone with the link' and is a browser-friendly format like MP4."
                      : "This video couldn't be loaded. Check that the link points directly to a playable video file (MP4/WebM) and try again."
                  );
                }}
              />
            )}

            {/* buffering spinner */}
            {waiting && !videoError && !needGesture && (
              <div className="overlay-buffering" aria-live="polite">
                <Spinner size={38} />
                <span>Buffering…</span>
              </div>
            )}

            {/* big play button when paused */}
            {!playing && !waiting && !videoError && !needGesture && (
              <button
                type="button"
                className={`overlay-play ${canControl ? "" : "is-locked"}`}
                onClick={handleTogglePlay}
                title={canControl ? "Play" : "Only the host can play"}
                aria-label={canControl ? "Play video" : "Only the host can play"}
              >
                {canControl ? <PlayIcon size={30} /> : <LockIcon size={26} />}
              </button>
            )}

            {/* autoplay blocked — ask for one click */}
            {needGesture && !videoError && (
              <button type="button" className="overlay-gesture" onClick={handleGestureClick}>
                <span className="overlay-gesture-icon">
                  <PlayIcon size={26} />
                </span>
                <span className="overlay-gesture-title">Click to join playback</span>
                <span className="overlay-gesture-sub">Your browser needs one tap before it can play with sound</span>
              </button>
            )}

            {/* error */}
            {videoError && (
              <div className="overlay-error" role="alert">
                <span className="overlay-error-icon">
                  <AlertTriangleIcon size={26} />
                </span>
                <p>{videoError}</p>
                <div className="overlay-error-actions">
                  <button type="button" className="btn primary small" onClick={handleRetryVideo}>
                    <SyncIcon size={15} /> Retry
                  </button>
                  {canControl && (
                    <button type="button" className="btn ghost small" onClick={() => onOpenPicker?.("link")}>
                      Change video
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* floating reactions */}
            {reactionsLayer}
          </div>

          {/* ---------- control bar ---------- */}
          <div className="player-controls">
            <div className="progress-row">
              <span className="time-label">{fmtTime(current)}</span>
              <div className="seek-wrap">
                <div className="seek-track" aria-hidden="true">
                  <div className="seek-buffered" style={{ width: `${isYouTube ? 0 : bufferedPct}%` }} />
                  <div className="seek-played" style={{ width: `${progressPct}%` }}>
                    <span className="seek-thumb" style={{ left: `${progressPct}%` }} />
                  </div>
                </div>
                <input
                  className="seek-input"
                  type="range"
                  min={0}
                  max={seekMax || 1}
                  step={0.1}
                  value={clampValue}
                  onChange={handleSeekInput}
                  onPointerUp={finishSeek}
                  onMouseUp={finishSeek}
                  onTouchEnd={finishSeek}
                  onTouchCancel={finishSeek}
                  onKeyUp={finishSeek}
                  onBlur={finishSeek}
                  disabled={!canControl || !seekMax}
                  aria-label="Seek"
                  aria-valuetext={`${fmtTime(current)} of ${seekMax ? fmtTime(seekMax) : "live"}`}
                />
              </div>
              <span className="time-label">{seekMax ? fmtTime(duration) : isLive ? "LIVE" : "--:--"}</span>
            </div>

            <div className="controls-row">
              <button
                type="button"
                className={`ctrl-btn play-toggle ${canControl ? "" : "locked"}`}
                onClick={handleTogglePlay}
                title={canControl ? (playing ? "Pause (Space)" : "Play (Space)") : "Only the host can control playback"}
                aria-label={playing ? "Pause" : "Play"}
              >
                {canControl ? playing ? <PauseIcon size={21} /> : <PlayIcon size={20} /> : <LockIcon size={19} />}
              </button>

              <button
                type="button"
                className="ctrl-btn"
                onClick={toggleMute}
                title={muted || volume === 0 ? "Unmute (M)" : "Mute (M)"}
                aria-label={muted || volume === 0 ? "Unmute" : "Mute"}
              >
                {muted || volume === 0 ? (
                  <VolumeMuteIcon size={20} />
                ) : volume < 0.5 ? (
                  <VolumeLowIcon size={20} />
                ) : (
                  <VolumeIcon size={20} />
                )}
              </button>
              <input
                className="volume-range"
                type="range"
                min={0}
                max={1}
                step={0.02}
                value={muted ? 0 : volume}
                onChange={handleVolume}
                aria-label="Volume"
                style={{ "--vol": `${Math.round((muted ? 0 : volume) * 100)}%` }}
              />

              <span className="play-state" aria-live="off">
                <span className={`state-dot ${playing ? "on" : ""}`} />
                {waiting && playing ? "Buffering…" : playing ? "Playing" : "Paused"}
              </span>

              <div className="spacer" />

              {subCount > 0 && (
                <button
                  type="button"
                  className={`ctrl-btn cc-btn ${activeSub >= 0 && !isYouTube ? "on" : ""}`}
                  onClick={cycleSubtitles}
                  title={
                    isYouTube
                      ? "For YouTube videos use YouTube's own CC button"
                      : activeSub >= 0
                        ? `Subtitles: ${activeSubName} — click to switch`
                        : "Subtitles off — click to turn on"
                  }
                  aria-label="Subtitles"
                >
                  <CaptionsIcon size={21} />
                  {!isYouTube && activeSub < 0 && <span className="cc-slash" aria-hidden="true" />}
                </button>
              )}

              <div className="speed-wrap" title={canControl ? "Playback speed" : "Only the host can change speed"}>
                <select
                  className="speed-select"
                  value={rate}
                  onChange={handleRateChange}
                  disabled={!canControl}
                  aria-label="Playback speed"
                >
                  {(isYouTube ? SPEEDS.filter((s) => s <= 2) : SPEEDS).map((s) => (
                    <option key={s} value={s}>
                      {s}×
                    </option>
                  ))}
                </select>
                <ChevronDownIcon size={13} className="speed-chevron" />
              </div>

              {canPip && (
                <button type="button" className="ctrl-btn hide-sm" onClick={togglePip} title="Picture-in-picture" aria-label="Picture-in-picture">
                  <PipIcon size={20} />
                </button>
              )}

              <button type="button" className="ctrl-btn" onClick={handleSyncNow} title="Sync everyone to my position" aria-label="Sync playback">
                <SyncIcon size={19} />
              </button>

              <button
                type="button"
                className="ctrl-btn"
                onClick={toggleFullscreen}
                title={isFullscreen ? "Exit fullscreen (F)" : "Fullscreen (F)"}
                aria-label={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
              >
                {isFullscreen ? <MinimizeIcon size={20} /> : <MaximizeIcon size={20} />}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
