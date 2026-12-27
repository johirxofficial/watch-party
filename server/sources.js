// Video source resolution: Google Drive, YouTube, direct file links, HLS streams,
// plus subtitle (SRT -> WebVTT) helpers.

import path from "node:path";
import crypto from "node:crypto";
import { DriveError, parseInput, getInfo, humanSize, extOf, mimeOf, resolveMovie as resolveDriveMovie } from "./drive.js";

const UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";

export const VIDEO_EXTS = new Set([
  "mp4", "webm", "mkv", "mov", "m4v", "ogv", "ogg", "avi", "ts", "3gp", "mpg", "mpeg", "wmv", "flv",
]);
export const STREAM_EXTS = new Set(["m3u8", "mpd"]);

const EXTRA_MIME = {
  m3u8: "application/vnd.apple.mpegurl",
  mpd: "application/dash+xml",
  ogv: "video/ogg",
  mpg: "video/mpeg",
  mpeg: "video/mpeg",
  wmv: "video/x-ms-wmv",
  flv: "video/x-flv",
  vtt: "text/vtt; charset=utf-8",
  srt: "text/plain; charset=utf-8",
};

/** Content-Type for uploaded media / subtitles (by file name). */
export function mediaMime(filename) {
  const ext = (extOf(filename) || "").toLowerCase();
  if (EXTRA_MIME[ext]) return EXTRA_MIME[ext];
  return mimeOf(filename, null) || "application/octet-stream";
}

// ---------- YouTube ----------

/** Extract an 11-character YouTube video ID from most YouTube URL formats. */
export function parseYouTube(input) {
  const raw = String(input || "").trim();
  if (!raw) return null;
  let url;
  try {
    url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/^(www|m|music)\./, "");
  if (host === "youtu.be") {
    const id = url.pathname.split("/").filter(Boolean)[0];
    return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
  }
  if (host === "youtube.com" || host === "youtube-nocookie.com") {
    if (url.pathname === "/watch") {
      const v = url.searchParams.get("v");
      return v && /^[A-Za-z0-9_-]{11}$/.test(v) ? v : null;
    }
    const m = url.pathname.match(/^\/(?:embed|shorts|live|v)\/([A-Za-z0-9_-]{11})/);
    if (m) return m[1];
  }
  return null;
}

export async function resolveYouTubeMovie(id) {
  let title = null;
  let author = null;
  try {
    const r = await fetch(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}&format=json`,
      { headers: { "user-agent": UA, accept: "application/json" }, signal: AbortSignal.timeout(5000) }
    );
    if (r.ok) {
      const j = await r.json().catch(() => null);
      if (j) {
        title = typeof j.title === "string" ? j.title : null;
        author = typeof j.author_name === "string" ? j.author_name : null;
      }
    }
  } catch {}
  return {
    kind: "youtube",
    id,
    input: `https://www.youtube.com/watch?v=${id}`,
    name: title || "YouTube video",
    author,
    thumbnail: `https://img.youtube.com/vi/${id}/hqdefault.jpg`,
    mime_type: "video/youtube",
    extension: null,
    size: null,
    size_human: null,
    is_video: true,
    view_url: `https://www.youtube.com/watch?v=${id}`,
    source: "youtube",
  };
}

// ---------- Direct video / stream links ----------

export async function resolveUrlMovie(input) {
  let raw = String(input || "").trim();
  if (!raw) throw new DriveError("Paste a video link first.", 400);
  if (!/^https?:\/\//i.test(raw)) {
    if (/^[\w-]+(\.[\w-]+)+(\/|$)/.test(raw)) raw = `https://${raw}`;
    else throw new DriveError("Enter a full link that starts with http:// or https://.", 400);
  }
  let u;
  try {
    u = new URL(raw);
  } catch {
    throw new DriveError("That doesn't look like a valid URL.", 400);
  }
  if (!["http:", "https:"].includes(u.protocol)) {
    throw new DriveError("Only http:// and https:// links are supported.", 400);
  }

  const urlExt = (extOf(u.pathname) || "").toLowerCase();
  let name = "";
  try {
    name = decodeURIComponent(path.posix.basename(u.pathname)) || u.hostname;
  } catch {
    name = path.posix.basename(u.pathname) || u.hostname;
  }
  let finalType = null;
  let size = null;
  let reachable = false;

  // Best-effort HEAD probe (short timeout; some servers don't support HEAD)
  try {
    const r = await fetch(raw, {
      method: "HEAD",
      redirect: "follow",
      headers: { "user-agent": UA },
      signal: AbortSignal.timeout(4500),
    });
    if (r.status >= 200 && r.status < 500) {
      reachable = true;
      const ct = (r.headers.get("content-type") || "").toLowerCase();
      finalType = ct || null;
      const cl = Number(r.headers.get("content-length"));
      if (Number.isFinite(cl) && cl > 0) size = cl;
      const cd = r.headers.get("content-disposition") || "";
      const fn =
        cd.match(/filename\*=UTF-8''([^;]+)/i)?.[1] || cd.match(/filename="?([^";]+)"?/i)?.[1] || null;
      if (fn) {
        try {
          name = decodeURIComponent(fn);
        } catch {
          name = fn;
        }
      }
      if (ct.startsWith("text/html") && !STREAM_EXTS.has(urlExt)) {
        throw new DriveError(
          "That link is a web page, not a direct video file. Use a direct video link (.mp4, .webm...) or an HLS .m3u8 stream.",
          400
        );
      }
    }
  } catch (e) {
    if (e instanceof DriveError) throw e;
    // network error / timeout → decide based on extension below
  }

  const isStream =
    STREAM_EXTS.has(urlExt) || Boolean(finalType && /mpegurl|dash\+xml/.test(finalType));
  const looksVideo =
    VIDEO_EXTS.has(urlExt) ||
    isStream ||
    Boolean(finalType && (finalType.startsWith("video/") || /octet-stream/.test(finalType)));

  if (!looksVideo) {
    if (reachable) {
      throw new DriveError(
        "This link doesn't look like a video or stream. Use a direct video file link (MP4, WebM, MOV...) or an HLS .m3u8 stream.",
        400
      );
    }
    throw new DriveError(
      "Couldn't verify this link as a video. Use a direct video file (.mp4, .webm, .mov...) or an HLS .m3u8 stream.",
      400
    );
  }

  const cleanName = name.replace(/[?#].*$/, "") || "Video";
  const mime = finalType && finalType.startsWith("video/") ? finalType : mediaMime(cleanName);
  return {
    kind: "url",
    id: `url_${crypto.randomBytes(5).toString("hex")}`,
    input: raw,
    url: raw,
    name: cleanName,
    mime_type: mime,
    extension: urlExt || null,
    size,
    size_human: humanSize(size),
    is_video: true,
    is_stream: isStream || /\.m3u8($|\?)/i.test(raw),
    thumbnail: null,
    view_url: raw,
    source: "direct-url",
  };
}

// ---------- Unified entry point ----------

/**
 * Resolve any pasted input into a playable movie object.
 * Order: YouTube → Google Drive (google.com links or bare Drive IDs) → direct URL/stream.
 */
export async function resolveSource(raw) {
  const input = String(raw || "").trim();
  if (!input) throw new DriveError("Paste a video link first.", 400);

  const ytId = parseYouTube(input);
  if (ytId) return resolveYouTubeMovie(ytId);

  let host = "";
  try {
    host = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`).hostname.toLowerCase();
  } catch {}
  const isDriveHost = /(^|\.)google\.com$/.test(host) || host.endsWith("googleusercontent.com");
  const bareDriveId = !/^https?:\/\//i.test(input) && /^[A-Za-z0-9_-]{10,}$/.test(input) && !input.includes(".");
  if (isDriveHost || bareDriveId) {
    // Keep Drive folder-specific error messages nice
    const p = parseInput(input);
    if (p?.hint === "folder") {
      throw new DriveError("That's a folder link. Paste the video file link (file/d/... or the file ID).", 400);
    }
    // Docs/Sheets native files are not playable videos — check for video-like files where possible
    const movie = await resolveDriveMovie(input);
    if (movie.is_google_native) {
      throw new DriveError("Google Docs/Sheets/Slides files can't be played as video. Upload a video file instead.", 400);
    }
    return { ...movie, kind: "drive", view_url: infoSafe(movie.view_url) };
  }

  return resolveUrlMovie(input);
}

function infoSafe(v) {
  return v || null;
}

// ---------- Subtitles (SRT → WebVTT) ----------

function padMs(ms) {
  return String(ms).padStart(3, "0");
}

/** Convert SubRip (.srt) text to WebVTT. Returns input as-is if already WebVTT. */
export function srtToVtt(text) {
  const src = String(text || "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const out = ["WEBVTT", ""];
  for (const line of src.split("\n")) {
    const m = line.match(
      /^\s*(\d{1,2}:\d{2}:\d{2}|\d{1,2}:\d{2})[,.](\d{1,3})\s*-->\s*(\d{1,2}:\d{2}:\d{2}|\d{1,2}:\d{2})[,.](\d{1,3})(.*)$/
    );
    if (m) {
      out.push(`${m[1]}.${padMs(m[2])} --> ${m[3]}.${padMs(m[4])}${m[5] || ""}`);
    } else if (/^\s*\d+\s*$/.test(line)) {
      // cue number — WebVTT doesn't need it
    } else {
      out.push(line);
    }
  }
  let result = out.join("\n").trim() + "\n";
  // Safety: if it already had WEBVTT, keep the original
  if (/^\s*WEBVTT/.test(src)) result = src.trim() + "\n";
  return result;
}

export function normalizeSubtitle(text) {
  const src = String(text || "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  if (!src.trim()) return "";
  if (/^\s*WEBVTT/.test(src)) return src.trim() + "\n";
  return srtToVtt(src);
}

/** Check if subtitle content looks usable (has at least one timestamp cue). */
export function looksLikeSubtitle(vtt) {
  return /-->/.test(vtt);
}

export { getInfo };
