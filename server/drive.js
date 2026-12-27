// Google Drive public file metadata & streaming logic
// (ported from src/drive.ts of the google-drive-api project for a persistent Node server without Vercel)

const UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";

export const FOLDER_MIME = "application/vnd.google-apps.folder";

const NATIVE = {
  document: { mime: "application/vnd.google-apps.document", kind: "document", def: "docx", formats: ["docx", "pdf", "txt", "html", "odt", "rtf", "epub"] },
  spreadsheets: { mime: "application/vnd.google-apps.spreadsheet", kind: "spreadsheets", def: "xlsx", formats: ["xlsx", "pdf", "csv", "tsv", "ods", "html"] },
  presentation: { mime: "application/vnd.google-apps.presentation", kind: "presentation", def: "pptx", formats: ["pptx", "pdf", "txt", "odp"] },
  drawings: { mime: "application/vnd.google-apps.drawing", kind: "drawings", def: "png", formats: ["png", "jpg", "svg", "pdf"] },
  forms: { mime: "application/vnd.google-apps.form", kind: "forms", def: "zip", formats: ["zip"] },
};

const MIME_BY_EXT = {
  mp4: "video/mp4", mkv: "video/x-matroska", webm: "video/webm", mov: "video/quicktime", avi: "video/x-msvideo",
  m4v: "video/mp4", "3gp": "video/3gpp", ts: "video/mp2t",
  mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", flac: "audio/flac", m4a: "audio/mp4",
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml",
  pdf: "application/pdf", txt: "text/plain", json: "application/json", zip: "application/zip", rar: "application/vnd.rar",
  "7z": "application/x-7z-compressed", apk: "application/vnd.android.package-archive", exe: "application/octet-stream",
  doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint", pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  csv: "text/csv", html: "text/html", md: "text/markdown", srt: "application/x-subrip",
};

export class DriveError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export function extOf(name) {
  if (!name) return null;
  const m = String(name).toLowerCase().match(/\.([a-z0-9]{1,10})$/);
  return m ? m[1] : null;
}

export function mimeOf(name, fallback) {
  const ext = extOf(name);
  if (ext && MIME_BY_EXT[ext]) return MIME_BY_EXT[ext];
  return fallback && fallback !== "application/octet-stream" ? fallback : fallback || null;
}

/**
 * Extracts { id, hint, native, resourcekey, input } from a Google Drive link or a bare file ID.
 */
export function parseInput(raw) {
  const input = String(raw || "").trim();
  if (!input) return null;
  if (/^[A-Za-z0-9_-]{10,}$/.test(input)) {
    return { id: input, hint: "unknown", native: null, resourcekey: null, input };
  }
  let url;
  try {
    url = new URL(input.startsWith("http") ? input : `https://${input}`);
  } catch {
    return null;
  }
  if (!/(^|\.)google\.com$/.test(url.hostname) && !url.hostname.endsWith("googleusercontent.com")) {
    return null;
  }
  const resourcekey = url.searchParams.get("resourcekey");
  const parts = url.pathname.split("/").filter(Boolean);
  let native = null;
  for (const k of Object.keys(NATIVE)) if (parts.includes(k)) native = k;
  let m = url.pathname.match(/\/folders\/([A-Za-z0-9_-]{10,})/);
  if (m) return { id: m[1], hint: "folder", native, resourcekey, input };
  m = url.pathname.match(/\/(?:file\/)?d\/([A-Za-z0-9_-]{10,})/);
  if (m) return { id: m[1], hint: "file", native, resourcekey, input };
  const qid = url.searchParams.get("id");
  if (qid && /^[A-Za-z0-9_-]{10,}$/.test(qid)) {
    return { id: qid, hint: "unknown", native, resourcekey, input };
  }
  m = url.pathname.match(/([A-Za-z0-9_-]{25,})/);
  if (m) return { id: m[1], hint: "unknown", native, resourcekey, input };
  return null;
}

function links(id, isFolder, native, resourcekey) {
  const rk = resourcekey ? `&resourcekey=${encodeURIComponent(resourcekey)}` : "";
  const kind = native && NATIVE[native] ? NATIVE[native].kind : null;
  return {
    view_url: isFolder
      ? `https://drive.google.com/drive/folders/${id}`
      : kind
        ? `https://docs.google.com/${kind}/d/${id}/edit`
        : `https://drive.google.com/file/d/${id}/view`,
    preview_url: isFolder
      ? `https://drive.google.com/embeddedfolderview?id=${id}#list`
      : `https://drive.google.com/file/d/${id}/preview`,
    download_url: isFolder
      ? null
      : kind
        ? `https://docs.google.com/${kind}/d/${id}/export?format=${NATIVE[native].def}`
        : `https://drive.google.com/uc?export=download&id=${id}${rk}`,
    direct_download_url: isFolder
      ? null
      : kind
        ? `https://docs.google.com/${kind}/d/${id}/export?format=${NATIVE[native].def}`
        : `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t${rk}`,
    stream_url: isFolder
      ? null
      : `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t${rk}`,
    thumbnail_url: `https://drive.google.com/thumbnail?id=${id}&sz=w800`,
  };
}

function extNameForMime(mime) {
  const map = { "video/mp4": "mp4", "video/webm": "webm", "video/x-matroska": "mkv" };
  return map[mime] || "bin";
}

function baseItem(p, over) {
  const isFolder = over.is_folder ?? p.hint === "folder";
  const name = over.name ?? null;
  const mime =
    over.mime_type ??
    (isFolder ? FOLDER_MIME : p.native ? NATIVE[p.native].mime : mimeOf(name));
  return {
    id: p.id,
    name,
    mime_type: mime,
    extension: extOf(name),
    size: over.size ?? null,
    size_human: humanSize(over.size ?? null),
    is_folder: isFolder,
    is_google_native: Boolean(p.native) || Boolean(mime && mime.startsWith("application/vnd.google-apps.") && !isFolder),
    created_at: over.created_at ?? null,
    modified_at: over.modified_at ?? null,
    description: over.description ?? null,
    thumbnail: over.thumbnail ?? `https://drive.google.com/thumbnail?id=${p.id}&sz=w800`,
    icon: over.icon ?? (mime ? `https://drive-thirdparty.googleusercontent.com/32/type/${encodeURIComponent(mime)}` : null),
    owner: over.owner ?? null,
    md5: over.md5 ?? null,
    width: over.width ?? null,
    height: over.height ?? null,
    duration_ms: over.duration_ms ?? null,
    ...links(p.id, isFolder, p.native, p.resourcekey),
    source: over.source || "public",
    ...(over.items_count !== undefined ? { items_count: over.items_count } : {}),
    ...(p.native ? { export_formats: NATIVE[p.native].formats } : {}),
  };
}

export function humanSize(bytes) {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return null;
  const units = ["B", "KB", "MB", "GB", "TB", "PB"];
  let n = bytes;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  return `${i === 0 ? n : n.toFixed(2)} ${units[i]}`;
}

async function fetchText(url) {
  const r = await fetch(url, {
    headers: { "user-agent": UA, accept: "text/html,*/*" },
    redirect: "follow",
  });
  return { status: r.status, text: await r.text() };
}

function decodeHtml(s) {
  return String(s)
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .trim();
}

/** Extracts the folder name and entries from the embedded view HTML of a public folder. */
export async function embeddedFolder(id) {
  const { status, text } = await fetchText(
    `https://drive.google.com/embeddedfolderview?id=${encodeURIComponent(id)}#list`
  );
  const titleM = text.match(/<title>([^<]*)<\/title>/i);
  const entries = [];
  const re =
    /<div class="flip-entry" id="entry-([A-Za-z0-9_-]+)"[\s\S]*?<a href="([^"]+)"[\s\S]*?<div class="flip-entry-title">([^<]*)<\/div>[\s\S]*?<div class="flip-entry-last-modified"><div>([^<]*)<\/div>/g;
  let m;
  while ((m = re.exec(text))) {
    entries.push({
      id: m[1],
      name: decodeHtml(m[3]),
      is_folder: m[2].includes("/folders/"),
      modified_text: decodeHtml(m[4]) || null,
    });
  }
  return { status, title: titleM ? decodeHtml(titleM[1]) : null, entries };
}

export function filenameFromDisposition(cd) {
  if (!cd) return null;
  const star = cd.match(/filename\*=UTF-8''([^;]+)/i);
  if (star) {
    try {
      return decodeURIComponent(star[1]);
    } catch {
      return star[1];
    }
  }
  const m = cd.match(/filename="?([^";]+)"?/i);
  return m ? m[1] : null;
}

export function downloadUpstreamUrl(p, format) {
  if (p.native && NATIVE[p.native]) {
    const fmt =
      format && NATIVE[p.native].formats.includes(String(format).toLowerCase())
        ? String(format).toLowerCase()
        : NATIVE[p.native].def;
    return `https://docs.google.com/${NATIVE[p.native].kind}/d/${p.id}/export?format=${fmt}`;
  }
  const rk = p.resourcekey ? `&resourcekey=${encodeURIComponent(p.resourcekey)}` : "";
  return `https://drive.usercontent.google.com/download?id=${p.id}&export=download&confirm=t${rk}`;
}

async function probeDownload(p) {
  const r = await fetch(downloadUpstreamUrl(p), {
    headers: { "user-agent": UA, range: "bytes=0-0" },
    redirect: "follow",
  });
  const name = filenameFromDisposition(r.headers.get("content-disposition"));
  let size = null;
  const cr = r.headers.get("content-range");
  if (cr) {
    const m = cr.match(/\/(\d+)\s*$/);
    if (m) size = Number(m[1]);
  }
  if (size === null && r.status === 200) {
    const cl = r.headers.get("content-length");
    if (cl) size = Number(cl);
  }
  const ct = r.headers.get("content-type");
  try {
    await r.body?.cancel();
  } catch {}
  return { status: r.status, name, size, contentType: ct };
}

/**
 * File/folder metadata (fetched publicly, without a GOOGLE_API_KEY).
 */
export async function getInfo(p) {
  const emb = await embeddedFolder(p.id).catch(() => null);
  if (emb && emb.status === 200 && (emb.entries.length > 0 || p.hint === "folder")) {
    return baseItem(p, {
      name: emb.title,
      is_folder: true,
      mime_type: FOLDER_MIME,
      items_count: emb.entries.length,
      source: "public-embedded",
    });
  }
  if (!p.native) {
    const probe = await probeDownload(p).catch(() => null);
    if (probe && probe.name) {
      return baseItem(p, {
        name: probe.name,
        size: probe.size,
        mime_type: mimeOf(probe.name, probe.contentType),
        is_folder: false,
        source: "public-download",
      });
    }
    if (probe && probe.status === 404) {
      throw new DriveError(
        "File not found, deleted, or not shared publicly. In Google Drive, set sharing to 'Anyone with the link'.",
        404
      );
    }
    if (probe && (probe.status === 401 || probe.status === 403)) {
      throw new DriveError(
        "This file is private or downloads are restricted. Only public files ('Anyone with the link') work.",
        403
      );
    }
  }
  if (emb && emb.status === 200 && emb.title) {
    return baseItem(p, { name: emb.title, is_folder: false, source: "public-embedded" });
  }
  throw new DriveError(
    "File not found, deleted, or not shared publicly. In Google Drive, set sharing to 'Anyone with the link'.",
    404
  );
}

/**
 * Fetches a download/stream Response from Google Drive.
 * Automatically submits the virus-scan confirmation form for large files when needed.
 * Forwards the Range header when present (important for video seeking).
 */
export async function fetchDownload(p, format, range, extraHeaders) {
  const headers = { "user-agent": UA, ...(extraHeaders || {}) };
  if (range) headers.range = range;
  let r = await fetch(downloadUpstreamUrl(p, format), { headers, redirect: "follow" });
  const ct = (r.headers.get("content-type") || "").toLowerCase();
  if (ct.includes("text/html")) {
    const html = await r.text();
    const form = html.match(/<form[^>]+action="([^"]+)"[^>]*>([\s\S]*?)<\/form>/i);
    if (form) {
      const action = decodeHtml(form[1]);
      const params = new URLSearchParams();
      const inputRe = /<input[^>]+name="([^"]+)"[^>]*value="([^"]*)"/g;
      let im;
      while ((im = inputRe.exec(form[2]))) params.set(im[1], decodeHtml(im[2]));
      const cookies = r.headers.get("set-cookie");
      const h2 = { "user-agent": UA, ...(extraHeaders || {}) };
      if (range) h2.range = range;
      if (cookies) h2.cookie = cookies.split(";")[0];
      r = await fetch(`${action}${action.includes("?") ? "&" : "?"}${params.toString()}`, {
        headers: h2,
        redirect: "follow",
      });
      const ct2 = (r.headers.get("content-type") || "").toLowerCase();
      if (!ct2.includes("text/html")) return r;
      await r.text().catch(() => "");
      throw new DriveError(
        "Google returned a confirmation page we could not complete. The file may be rate-limited or restricted.",
        502
      );
    }
    if (/sign in|request access|you need access/i.test(html)) {
      throw new DriveError("This file is private. Only public files ('Anyone with the link') work.", 403);
    }
    if (r.status === 404 || /not found/i.test(html)) {
      throw new DriveError("File not found, deleted, or not shared publicly.", 404);
    }
    throw new DriveError(
      "Google did not return the file. It may be rate-limited, restricted, or a folder link.",
      502
    );
  }
  return r;
}

/**
 * Validates a Drive link/ID and builds the movie object for WatchParty.
 */
export async function resolveMovie(raw) {
  const input = String(raw || "").trim();
  if (!input) throw new DriveError("Paste a Google Drive video link or file ID.", 400);
  const p = parseInput(input);
  if (!p) throw new DriveError("Enter a valid Google Drive link or file ID.", 400);
  if (p.hint === "folder") {
    throw new DriveError("That is a folder link. Paste the video file link (file/d/... or the file ID).", 400);
  }
  const info = await getInfo(p);
  if (info.is_folder) {
    throw new DriveError("That is a folder. Paste the video file link (file/d/... or the file ID).", 400);
  }
  const mime = String(info.mime_type || "").toLowerCase();
  const looksVideo =
    mime.startsWith("video/") ||
    (info.extension && ["mp4", "webm", "mkv", "mov", "m4v", "ogv", "ogg"].includes(info.extension));
  if (!looksVideo && !info.is_google_native) {
    // Non-video files aren't blocked here, but the client is told so it can show a clear message.
    console.warn(`[watch-party] note: "${info.name}" is not a video file (${info.mime_type})`);
  }
  return {
    id: info.id,
    input,
    name: info.name || `video-${info.id}.${extNameForMime(mime)}`,
    mime_type: info.mime_type,
    extension: info.extension,
    size: info.size,
    size_human: info.size_human,
    is_google_native: info.is_google_native,
    is_video: looksVideo,
    thumbnail: info.thumbnail_url || info.thumbnail || null,
    view_url: info.view_url,
    source: info.source,
  };
}
