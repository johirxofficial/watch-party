// Small shared helpers

/** 75 -> "1:15", 3675 -> "1:01:15" */
export function fmtTime(sec) {
  const s = Number(sec);
  if (!Number.isFinite(s) || s < 0) return "0:00";
  const total = Math.floor(s);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const ss = total % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(ss)}` : `${m}:${pad(ss)}`;
}

/** Timestamp -> "14:05" in the viewer's own locale */
export function fmtClock(ts) {
  try {
    return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    const d = new Date(ts);
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  }
}

/** "3.4 MB" from a byte count (client side, no server call needed) */
export function fmtBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return "";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${i === 0 ? v : v.toFixed(v >= 100 ? 0 : 1)} ${units[i]}`;
}

/** "2h 14m" style countdown for an expiry timestamp */
export function fmtCountdown(ts) {
  const diff = Number(ts) - Date.now();
  if (!Number.isFinite(diff) || diff <= 0) return "soon";
  const mins = Math.round(diff / 60000);
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

/** One stable user id per browser tab (survives refresh, so you keep your seat) */
export function getUserId() {
  try {
    let id = sessionStorage.getItem("wp-userid");
    if (!id) {
      id =
        typeof crypto !== "undefined" && crypto.randomUUID
          ? crypto.randomUUID()
          : `u-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      sessionStorage.setItem("wp-userid", id);
    }
    return id;
  } catch {
    return `u-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }
}

export async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {}
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

/** "https://drive.google.com/file/d/ID/view" → "drive" (for badges) */
export function sourceLabel(movie) {
  if (!movie) return "";
  switch (movie.kind) {
    case "youtube":
      return "YouTube";
    case "drive":
      return "Google Drive";
    case "upload":
      return "Uploaded";
    case "url":
      return movie.is_stream ? "Live stream" : "Direct link";
    default:
      return movie.source || "Video";
  }
}
