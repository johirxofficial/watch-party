// WatchParty — Express + Socket.IO server
// Serves the built frontend, real-time rooms/sync/chat, media resolution, uploads & streaming.

import express from "express";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { Server } from "socket.io";

import {
  DriveError,
  parseInput,
  getInfo,
  fetchDownload,
  filenameFromDisposition,
  mimeOf,
  humanSize,
  extOf,
} from "./drive.js";
import {
  resolveSource,
  mediaMime,
  normalizeSubtitle,
  looksLikeSubtitle,
  VIDEO_EXTS,
} from "./sources.js";
import {
  rooms,
  loadRooms,
  createRoom,
  getRoom,
  normalizeCode,
  hashPassword,
  colorForUser,
  playbackPayload,
  usersList,
  publicRoomPresence,
  roomSnapshot,
  systemMessage,
  pushMessage,
  touchRoom,
  saveRoomsSoon,
  saveRoomsNow,
  pruneOldRooms,
  issueMemberToken,
  memberFromToken,
  revokeTokensForSocket,
  UPLOADS_DIR,
  ensureRoomUploadsDir,
  ROOM_TTL_MS,
} from "./rooms.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const DIST_DIR = path.join(ROOT_DIR, "dist");

const PORT = Number(process.env.PORT) || 3001;
const HOST = process.env.HOST || "0.0.0.0";
const MAX_UPLOAD_MB = Math.max(1, Number(process.env.MAX_UPLOAD_MB) || 4096);
const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;
const MAX_SUBTITLE_BYTES = 2 * 1024 * 1024;

const ALLOWED_REACTIONS = ["👍", "❤️", "😂", "😮", "😭", "🔥", "🎉", "👏"];

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: true, methods: ["GET", "POST"] },
  maxHttpBufferSize: 100_000,
});

// ============================================================
// Presence — who is online (site-wide counts + per-room roster)
// ============================================================

// socket.id -> { userId, name, color, roomCode, idle, lastSeen, connectedAt }
const presence = new Map();
let presenceBroadcastTimer = null;
let lastPresenceKey = "";

function presenceEntry(socket) {
  let entry = presence.get(socket.id);
  if (!entry) {
    entry = {
      userId: socket.data.userId || null,
      name: null,
      color: null,
      roomCode: null,
      idle: false,
      lastSeen: Date.now(),
      connectedAt: Date.now(),
    };
    presence.set(socket.id, entry);
  }
  return entry;
}

/** Site-wide presence: unique people connected, people in rooms, and live rooms. */
function computePresence() {
  const people = new Set();
  const inRooms = new Set();
  const liveRooms = new Set();
  for (const [socketId, p] of presence) {
    const key = p.userId ? `u:${p.userId}` : `s:${socketId}`;
    people.add(key);
    if (p.roomCode) {
      inRooms.add(key);
      liveRooms.add(p.roomCode);
    }
  }
  return {
    online: people.size,
    inRooms: inRooms.size,
    rooms: liveRooms.size,
    updatedAt: Date.now(),
  };
}

function broadcastPresence() {
  const payload = computePresence();
  const key = `${payload.online}:${payload.inRooms}:${payload.rooms}`;
  if (key === lastPresenceKey) return;
  lastPresenceKey = key;
  io.emit("presence:updated", payload);
}

function schedulePresence() {
  if (presenceBroadcastTimer) return;
  presenceBroadcastTimer = setTimeout(() => {
    presenceBroadcastTimer = null;
    broadcastPresence();
  }, 120);
  presenceBroadcastTimer.unref?.();
}

/** Push the public roster to anyone watching a room (gate screen / invite page). */
function emitRoomPresence(room) {
  if (!room) return;
  io.to(`watch:${room.code}`).emit("room:presence", publicRoomPresence(room));
}

app.disable("x-powered-by");
app.use(express.json({ limit: "100kb" }));

// CORS (so other sites / apps can call the API too)
app.use((req, res, next) => {
  res.setHeader("access-control-allow-origin", "*");
  res.setHeader("access-control-allow-methods", "GET, POST, HEAD, OPTIONS");
  res.setHeader("access-control-allow-headers", "*");
  res.setHeader(
    "access-control-expose-headers",
    "Content-Length, Content-Type, Content-Disposition, Content-Range, Accept-Ranges"
  );
  if (req.method === "OPTIONS") return res.status(204).end();
  next();
});

function fail(res, message, status = 400) {
  if (!res.headersSent) res.status(status).json({ ok: false, error: { message, status } });
}

function sanitizeDisplayName(raw) {
  let name = String(raw || "").replace(/[\u0000-\u001f\u007f]/g, "").trim();
  name = name.replace(/^.*[\\/]/, ""); // strip any path
  if (name.length > 150) name = name.slice(0, 150);
  return name || "video";
}

// ============================================================
// REST API
// ============================================================

app.get("/api/health", (req, res) => {
  res.json({
    ok: true,
    data: {
      status: "online",
      name: "WatchParty",
      version: "2.0.0",
      rooms: rooms.size,
      online: computePresence().online,
      uptime_sec: Math.round(process.uptime()),
      room_ttl_hours: Math.round(ROOM_TTL_MS / 3600000),
      max_upload_mb: MAX_UPLOAD_MB,
    },
  });
});

// Who is online right now (site-wide counts; per-room rosters travel over Socket.IO)
app.get("/api/presence", (req, res) => {
  res.json({ ok: true, data: computePresence() });
});

// Create a room
app.post("/api/rooms", async (req, res) => {
  try {
    const body = req.body || {};
    const password = body.password ? String(body.password).trim() : "";
    if (password.length > 60) return fail(res, "Password can be at most 60 characters.", 400);

    let movie = null;
    const rawSource = body.movieUrl ?? body.source ?? "";
    if (String(rawSource).trim()) {
      movie = await resolveSource(rawSource);
    }

    const room = createRoom({ password: password || undefined });
    if (movie) {
      room.movie = movie;
      room.lastActivity = Date.now();
      saveRoomsSoon();
    }
    res.json({ ok: true, data: { code: room.code, movie } });
  } catch (e) {
    if (e instanceof DriveError) return fail(res, e.message, e.status);
    console.error("[watch-party] room create error:", e);
    fail(res, "Could not create the room. Please try again.", 500);
  }
});

// Room summary (before joining)
app.get("/api/rooms/:code", (req, res) => {
  const room = getRoom(req.params.code);
  if (!room) return fail(res, "Room not found. Check the code or ask for a new invite link.", 404);
  res.json({
    ok: true,
    data: {
      code: room.code,
      exists: true,
      hasPassword: Boolean(room.passwordHash),
      online: room.users.size,
      movie: room.movie ? { name: room.movie.name, kind: room.movie.kind, thumbnail: room.movie.thumbnail } : null,
    },
  });
});

// Google Drive metadata proxy
app.get("/api/drive/info", async (req, res) => {
  try {
    const raw = req.query.url || req.query.link || req.query.id || "";
    const p = parseInput(String(raw));
    if (!p) return fail(res, "Enter a valid Google Drive link or file ID.", 400);
    const info = await getInfo(p);
    res.json({ ok: true, data: info });
  } catch (e) {
    if (e instanceof DriveError) return fail(res, e.message, e.status);
    console.error("[watch-party] drive info error:", e);
    fail(res, "Something went wrong while talking to Google Drive.", 502);
  }
});

// Google Drive video streaming proxy (Range supported)
app.get("/api/drive/stream", async (req, res) => {
  try {
    const raw = req.query.url || req.query.link || req.query.id || "";
    const p = parseInput(String(raw));
    if (!p) return fail(res, "Enter a valid Google Drive link or file ID.", 400);
    if (p.hint === "folder") return fail(res, "That's a folder link. Paste the video file link instead.", 400);

    let upstream;
    try {
      upstream = await fetchDownload(p, null, req.headers.range || null, {
        "accept-encoding": "identity",
      });
    } catch (e) {
      if (e instanceof DriveError) return fail(res, e.message, e.status);
      throw e;
    }

    if (!upstream.ok && upstream.status !== 206) {
      try {
        await upstream.body?.cancel();
      } catch {}
      const status = upstream.status === 404 ? 404 : upstream.status === 403 ? 403 : 502;
      const message =
        status === 404
          ? "File not found, deleted, or not shared publicly. Make sure sharing is set to 'Anyone with the link'."
          : status === 403
            ? "This file is private or downloads are restricted."
            : "Google did not return the file. It may be temporarily rate-limited.";
      return fail(res, message, status);
    }

    const name = filenameFromDisposition(upstream.headers.get("content-disposition")) || p.id;
    const upstreamType = upstream.headers.get("content-type");
    res.status(upstream.status);
    res.setHeader(
      "content-type",
      upstreamType && upstreamType !== "application/octet-stream"
        ? upstreamType
        : mimeOf(name, upstreamType) || "application/octet-stream"
    );
    res.setHeader("content-disposition", `inline; filename*=UTF-8''${encodeURIComponent(name)}`);
    for (const h of ["content-length", "content-range", "accept-ranges", "last-modified", "etag"]) {
      const v = upstream.headers.get(h);
      if (v) res.setHeader(h, v);
    }
    if (!res.getHeader("accept-ranges")) res.setHeader("accept-ranges", "bytes");
    res.setHeader("cache-control", "no-store");

    if (req.method === "HEAD" || !upstream.body) {
      try {
        await upstream.body?.cancel();
      } catch {}
      return res.end();
    }

    const nodeStream = Readable.fromWeb(upstream.body);
    let closed = false;
    const cleanup = () => {
      if (closed) return;
      closed = true;
      try {
        nodeStream.destroy();
      } catch {}
    };
    req.on("close", cleanup);
    res.on("close", cleanup);
    res.on("error", cleanup);
    nodeStream.on("error", () => {
      try {
        res.destroy();
      } catch {}
    });
    nodeStream.pipe(res);
  } catch (e) {
    console.error("[watch-party] stream error:", e);
    if (!res.headersSent) fail(res, "Something went wrong while streaming. Please try again.", 502);
    else {
      try {
        res.destroy();
      } catch {}
    }
  }
});

// ---------- Authorization helper for uploads ----------

function authorizeRoomControl(req, res) {
  const code = normalizeCode(req.query.room);
  const room = rooms.get(code);
  if (!room) {
    fail(res, "Room not found. It may have expired after 24 hours of inactivity.", 404);
    return null;
  }
  const member = memberFromToken(room, req.headers["x-member-token"]);
  if (!member) {
    fail(res, "You're not authorized to upload in this room. Refresh the page and rejoin.", 403);
    return null;
  }
  const user = [...room.users.values()].find((u) => u.id === member.userId) || null;
  if (!user) {
    fail(res, "You've left this room. Rejoin to upload.", 403);
    return null;
  }
  if (room.controlMode === "host-only" && room.hostId !== member.userId) {
    fail(res, "Only the host can change the video while host-only control is on.", 403);
    return null;
  }
  return { room, user, member };
}

function cleanupMovieAssets(room, oldMovie, oldSubs) {
  try {
    if (oldMovie?.kind === "upload" && oldMovie.id) {
      fs.rmSync(path.join(UPLOADS_DIR, room.code, oldMovie.id), { recursive: true, force: true });
    }
  } catch {}
  for (const s of oldSubs || []) {
    try {
      fs.rmSync(path.join(UPLOADS_DIR, room.code, "subs", s.file), { force: true });
    } catch {}
  }
}

function applyMovie(room, movie, sysText) {
  const oldMovie = room.movie;
  const oldSubs = room.subtitles || [];
  room.movie = movie;
  room.playback = { isPlaying: false, currentTime: 0, playbackRate: 1, updatedAt: Date.now() };
  room.subtitles = [];
  room.lastActivity = Date.now();
  cleanupMovieAssets(room, oldMovie, oldSubs);
  const sys = systemMessage(sysText);
  pushMessage(room, sys);
  io.to(room.code).emit("movie:changed", { movie, playback: playbackPayload(room), subtitles: [] });
  io.to(room.code).emit("chat:new", sys);
  saveRoomsSoon();
}

// ---------- Upload a local video ----------
// Raw binary body upload (streamed directly to disk). Header: x-member-token
app.post("/api/upload/video", (req, res) => {
  const auth = authorizeRoomControl(req, res);
  if (!auth) {
    req.resume();
    return;
  }
  const { room, user } = auth;

  const displayName = sanitizeDisplayName(req.query.name || "video.mp4");
  const ext = (extOf(displayName) || "").toLowerCase();
  if (!VIDEO_EXTS.has(ext)) {
    req.resume();
    return fail(res, "Unsupported video file type. Use MP4, WebM, MOV, MKV, M4V, OGV, AVI or similar.", 400);
  }
  const declared = Number(req.headers["content-length"] || 0);
  if (declared && declared > MAX_UPLOAD_BYTES) {
    req.resume();
    return fail(res, `File is too large. The upload limit is ${MAX_UPLOAD_MB} MB.`, 413);
  }

  const dir = ensureRoomUploadsDir(room.code);
  const id = `up_${crypto.randomBytes(6).toString("hex")}`;
  const dirPath = path.join(dir, id);
  const tmpDir = path.join(dir, `${id}.part`);
  try {
    fs.mkdirSync(dirPath, { recursive: true });
  } catch {
    req.resume();
    return fail(res, "Could not prepare storage for the upload.", 500);
  }
  const filename = `video.${ext}`;
  const tmp = path.join(dirPath, `${filename}.part`);
  const dest = path.join(dirPath, filename);

  let received = 0;
  let aborted = false;
  const out = fs.createWriteStream(tmp);

  const abortUpload = (status, message) => {
    if (aborted) return;
    aborted = true;
    try {
      out.destroy();
    } catch {}
    try {
      req.unpipe(out);
    } catch {}
    try {
      req.resume(); // drain remaining data so the client can read our JSON error
    } catch {}
    fs.rm(dirPath, { recursive: true, force: true }, () => {});
    fail(res, message, status);
  };

  req.on("data", (chunk) => {
    received += chunk.length;
    if (received > MAX_UPLOAD_BYTES) {
      abortUpload(413, `File is too large. The upload limit is ${MAX_UPLOAD_MB} MB.`);
    }
  });
  req.on("aborted", () => {
    if (aborted) return;
    aborted = true;
    try {
      out.destroy();
    } catch {}
    fs.rm(dirPath, { recursive: true, force: true }, () => {});
  });
  req.on("error", () => {
    if (aborted) return;
    aborted = true;
    try {
      out.destroy();
    } catch {}
    fs.rm(dirPath, { recursive: true, force: true }, () => {});
  });
  out.on("error", (e) => abortUpload(500, `Could not save the uploaded file: ${e.message}`));

  out.on("finish", () => {
    if (aborted) return;
    if (received === 0) {
      fs.rm(dirPath, { recursive: true, force: true }, () => {});
      return fail(res, "The uploaded file was empty.", 400);
    }
    try {
      fs.renameSync(tmp, dest);
    } catch (e) {
      fs.rm(dirPath, { recursive: true, force: true }, () => {});
      return fail(res, "Could not finalize the upload.", 500);
    }
    const movie = {
      kind: "upload",
      id,
      input: displayName,
      name: displayName,
      url: `/api/uploads/${room.code}/${id}/${filename}`,
      mime_type: mediaMime(filename),
      extension: ext,
      size: received,
      size_human: humanSize(received),
      is_video: true,
      thumbnail: null,
      view_url: null,
      source: "local-upload",
      uploaded_by: user.name,
    };
    applyMovie(room, movie, `${user.name} uploaded a new video: ${displayName}`);
    res.json({ ok: true, data: { movie } });
  });

  req.pipe(out);
  // Clean up an empty placeholder dir if the temp path was used (kept simple: tmpDir unused)
  void tmpDir;
});

// ---------- Upload subtitles (.srt or .vtt) ----------
const rawBody = express.raw({ type: () => true, limit: MAX_SUBTITLE_BYTES + 1024 });
app.post("/api/upload/subtitle", rawBody, (req, res) => {
  const auth = authorizeRoomControl(req, res);
  if (!auth) return;
  const { room, user } = auth;

  const displayName = sanitizeDisplayName(req.query.name || "subtitles.vtt");
  const ext = (extOf(displayName) || "").toLowerCase();
  if (!["vtt", "srt"].includes(ext)) {
    return fail(res, "Subtitle files must be .srt or .vtt.", 400);
  }
  const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.from(typeof req.body === "string" ? req.body : "");
  if (!buf.length) return fail(res, "The subtitle file is empty.", 400);
  if (buf.length > MAX_SUBTITLE_BYTES) return fail(res, "Subtitle file is too large (max 2 MB).", 413);

  const vtt = normalizeSubtitle(buf.toString("utf8"));
  if (!looksLikeSubtitle(vtt)) {
    return fail(res, "That doesn't look like a valid subtitle file (no timestamp cues found).", 400);
  }

  const dir = path.join(ensureRoomUploadsDir(room.code), "subs");
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {
    return fail(res, "Could not prepare storage for the subtitle.", 500);
  }
  const subId = `sub_${crypto.randomBytes(6).toString("hex")}`;
  const filename = `${subId}.vtt`;
  try {
    fs.writeFileSync(path.join(dir, filename), vtt, "utf8");
  } catch {
    return fail(res, "Could not save the subtitle file.", 500);
  }
  const subtitle = {
    id: subId,
    name: displayName,
    file: filename,
    url: `/api/uploads/${room.code}/subs/${filename}`,
    uploaded_by: user.name,
  };
  if (!Array.isArray(room.subtitles)) room.subtitles = [];
  room.subtitles.push(subtitle);
  room.lastActivity = Date.now();
  const sys = systemMessage(`${user.name} added subtitles: ${displayName}`);
  pushMessage(room, sys);
  io.to(room.code).emit("subtitles:updated", { subtitles: room.subtitles });
  io.to(room.code).emit("chat:new", sys);
  saveRoomsSoon();
  res.json({ ok: true, data: { subtitle, subtitles: room.subtitles } });
});

// ---------- Serve uploaded files with Range support ----------
app.get("/api/uploads/:room/:folder/:file", (req, res) => {
  const { room, folder, file } = req.params;
  const validRoom = /^[A-Z0-9]{4,12}$/.test(room);
  const validFolder = folder === "subs" || /^up_[a-f0-9]{12}$/.test(folder);
  const validFile = /^video\.[a-z0-9]{2,5}$/.test(file) || /^sub_[a-f0-9]{12}\.vtt$/.test(file);
  if (!validRoom || !validFolder || !validFile) return fail(res, "Invalid file path.", 400);

  const root = path.resolve(UPLOADS_DIR) + path.sep;
  const resolved = path.resolve(UPLOADS_DIR, room, folder, file);
  if (!resolved.startsWith(root)) return fail(res, "Invalid file path.", 400);

  fs.stat(resolved, (err, stat) => {
    if (err || !stat.isFile()) return fail(res, "File not found. It may have been removed.", 404);
    const total = stat.size;
    res.setHeader("content-type", mediaMime(file));
    res.setHeader("accept-ranges", "bytes");
    res.setHeader("cache-control", "no-store");

    const range = req.headers.range;
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(String(range).trim());
      if (!m || (m[1] === "" && m[2] === "")) {
        res.setHeader("content-range", `bytes */${total}`);
        return res.status(416).end();
      }
      let start;
      let end;
      if (m[1] === "") {
        const len = Number(m[2]);
        start = Math.max(0, total - len);
        end = total - 1;
      } else {
        start = Number(m[1]);
        end = m[2] === "" ? total - 1 : Math.min(Number(m[2]), total - 1);
      }
      if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= total) {
        res.setHeader("content-range", `bytes */${total}`);
        return res.status(416).end();
      }
      res.status(206);
      res.setHeader("content-range", `bytes ${start}-${end}/${total}`);
      res.setHeader("content-length", end - start + 1);
      if (req.method === "HEAD") return res.end();
      const stream = fs.createReadStream(resolved, { start, end });
      stream.on("error", () => res.destroy());
      res.on("close", () => stream.destroy());
      return stream.pipe(res);
    }

    res.status(200);
    res.setHeader("content-length", total);
    if (req.method === "HEAD") return res.end();
    const stream = fs.createReadStream(resolved);
    stream.on("error", () => res.destroy());
    res.on("close", () => stream.destroy());
    stream.pipe(res);
  });
});

// ---------- Static frontend (production build) ----------
if (fs.existsSync(path.join(DIST_DIR, "index.html"))) {
  app.use(express.static(DIST_DIR, { index: false }));
  app.get("*", (req, res, next) => {
    if (req.path.startsWith("/api") || req.path.startsWith("/socket.io")) return next();
    res.sendFile(path.join(DIST_DIR, "index.html"));
  });
}

app.use("/api", (req, res) => fail(res, "Route not found.", 404));

// Express error handler (incl. body too large / invalid JSON)
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err?.type === "entity.parse.failed") return fail(res, "Request body is not valid JSON.", 400);
  if (err?.type === "entity.too.large") return fail(res, "Request body is too large.", 413);
  console.error("[watch-party] express error:", err);
  fail(res, "Something went wrong on the server.", 500);
});

// ============================================================
// Socket.IO — rooms, sync, chat
// ============================================================

function currentRoom(socket) {
  if (!socket.data.roomCode) return null;
  return rooms.get(socket.data.roomCode) || null;
}

function currentUser(room, socket) {
  return room?.users.get(socket.id) || null;
}

function canControl(room, socket) {
  if (!room) return false;
  if (room.controlMode === "everyone") return true;
  return room.hostId === socket.data.userId;
}

function denyControl(socket) {
  socket.emit("room:error", { message: "Only the host can control playback while host-only mode is on." });
}

function broadcastUsers(room) {
  io.to(room.code).emit("users:updated", {
    users: usersList(room),
    hostId: room.hostId,
    controlMode: room.controlMode,
  });
  emitRoomPresence(room);
}

function leaveCurrentRoom(socket) {
  const code = socket.data.roomCode;
  if (!code) return;
  const room = rooms.get(code);
  socket.data.roomCode = null;
  socket.leave(code);
  const p = presence.get(socket.id);
  if (p) {
    p.roomCode = null;
    p.name = null;
    p.color = null;
    p.idle = false;
    p.lastSeen = Date.now();
  }
  schedulePresence();
  if (!room) return;
  revokeTokensForSocket(room, socket.id);
  const user = room.users.get(socket.id);
  if (!user) return;
  room.users.delete(socket.id);
  room.lastActivity = Date.now();

  // Transfer host if the host left and has no other connection
  if (room.hostId === user.id && ![...room.users.values()].some((u) => u.id === user.id)) {
    const next = room.users.values().next().value;
    room.hostId = next ? next.id : null;
    if (next) {
      const sys = systemMessage(`${next.name} is now the host`);
      pushMessage(room, sys);
      io.to(code).emit("chat:new", sys);
    }
  }

  const sys = systemMessage(`${user.name} left the room`);
  pushMessage(room, sys);
  broadcastUsers(room);
  io.to(code).emit("chat:new", sys);
  saveRoomsSoon();
}

io.on("connection", (socket) => {
  // ---------- Presence ----------

  presence.set(socket.id, {
    userId: socket.data.userId || null,
    name: null,
    color: null,
    roomCode: null,
    idle: false,
    lastSeen: Date.now(),
    connectedAt: Date.now(),
  });
  schedulePresence();

  // A page told us who is behind this socket (home page / lobby). Reply with the current counts.
  socket.on("presence:hello", (payload, ack) => {
    if (typeof payload === "function") {
      ack = payload;
      payload = null;
    }
    const reply = (data) => typeof ack === "function" && ack(data);
    const p = presenceEntry(socket);
    const uid = String(payload?.userId || "").slice(0, 80);
    if (uid) p.userId = uid;
    p.lastSeen = Date.now();
    if (!p.roomCode) p.idle = Boolean(payload?.idle);
    reply({ ok: true, data: computePresence() });
    schedulePresence();
  });

  // Periodic heartbeat: keeps lastSeen fresh and reports whether the tab is hidden / idle.
  socket.on("presence:heartbeat", (payload) => {
    const p = presence.get(socket.id);
    if (!p) return;
    p.lastSeen = Date.now();
    const idle = Boolean(payload?.idle);
    if (p.roomCode) {
      const room = rooms.get(p.roomCode);
      const user = room?.users.get(socket.id);
      if (user && Boolean(user.idle) !== idle) {
        user.idle = idle;
        broadcastUsers(room);
      }
    } else {
      p.idle = idle;
    }
  });

  // Watch a room's public roster before joining (gate screen).
  socket.on("room:watch", (payload, ack) => {
    const reply = (data) => typeof ack === "function" && ack(data);
    const code = normalizeCode(payload?.code);
    const room = rooms.get(code);
    if (!room) return reply({ ok: false, error: "Room not found." });
    socket.join(`watch:${code}`);
    reply({ ok: true, data: publicRoomPresence(room) });
  });

  socket.on("room:unwatch", (payload) => {
    const code = normalizeCode(payload?.code);
    if (code) socket.leave(`watch:${code}`);
  });

  // ---------- Room ----------

  socket.on("room:join", (payload, ack) => {
    const reply = (data) => typeof ack === "function" && ack(data);
    try {
      const code = normalizeCode(payload?.code);
      const room = rooms.get(code);
      if (!room) return reply({ ok: false, error: "Room not found. Check the code or ask for a new invite link." });

      if (room.passwordHash) {
        const pass = String(payload?.password || "");
        if (hashPassword(code, pass) !== room.passwordHash) {
          return reply({ ok: false, needPassword: true, error: "Incorrect password. Please try again." });
        }
      }

      let name = String(payload?.name || "").trim().replace(/\s+/g, " ").slice(0, 30);
      if (!name) name = "Guest";
      const userId = String(payload?.userId || crypto.randomUUID()).slice(0, 80);

      if (socket.data.roomCode && socket.data.roomCode !== code) leaveCurrentRoom(socket);
      if (room.users.has(socket.id)) {
        revokeTokensForSocket(room, socket.id);
        room.users.delete(socket.id);
      }

      const user = {
        id: userId,
        name,
        color: colorForUser(userId),
        buffering: false,
        idle: false,
        since: Date.now(),
      };
      room.users.set(socket.id, user);
      socket.join(code);
      socket.data.roomCode = code;
      socket.data.userId = userId;

      const p = presenceEntry(socket);
      p.userId = userId;
      p.name = name;
      p.color = user.color;
      p.roomCode = code;
      p.idle = false;
      p.lastSeen = Date.now();
      schedulePresence();

      const hostHere = [...room.users.values()].some((u) => u.id === room.hostId);
      if (!room.hostId || !hostHere) room.hostId = userId;

      room.lastActivity = Date.now();
      const token = issueMemberToken(room, socket.id, userId);

      const sys = systemMessage(`${name} joined the room`);
      pushMessage(room, sys);

      reply({
        ok: true,
        you: { id: userId, name, color: user.color, isHost: room.hostId === userId, token },
        state: roomSnapshot(room),
      });
      broadcastUsers(room);
      socket.to(code).emit("chat:new", sys);
      saveRoomsSoon();
    } catch (e) {
      console.error("[watch-party] join error:", e);
      reply({ ok: false, error: "Could not join the room." });
    }
  });

  socket.on("room:leave", (payload, ack) => {
    if (typeof payload === "function") ack = payload; // allow both emit("room:leave", cb) and emit("room:leave", null, cb)
    leaveCurrentRoom(socket);
    if (typeof ack === "function") ack({ ok: true });
  });

  // ---------- Playback sync ----------

  socket.on("player:play", (payload) => {
    const room = currentRoom(socket);
    if (!room) return;
    if (!canControl(room, socket)) return denyControl(socket);
    const time = Number(payload?.time);
    room.playback = {
      ...room.playback,
      isPlaying: true,
      currentTime: Number.isFinite(time) && time >= 0 ? time : room.playback.currentTime,
      updatedAt: Date.now(),
    };
    touchRoom(room);
    io.to(room.code).emit("sync:state", playbackPayload(room));
  });

  socket.on("player:pause", (payload) => {
    const room = currentRoom(socket);
    if (!room) return;
    if (!canControl(room, socket)) return denyControl(socket);
    const time = Number(payload?.time);
    room.playback = {
      ...room.playback,
      isPlaying: false,
      currentTime: Number.isFinite(time) && time >= 0 ? time : room.playback.currentTime,
      updatedAt: Date.now(),
    };
    touchRoom(room);
    io.to(room.code).emit("sync:state", playbackPayload(room));
  });

  socket.on("player:seek", (payload) => {
    const room = currentRoom(socket);
    if (!room) return;
    if (!canControl(room, socket)) return denyControl(socket);
    const time = Number(payload?.time);
    if (!Number.isFinite(time) || time < 0) return;
    room.playback = { ...room.playback, currentTime: time, updatedAt: Date.now() };
    touchRoom(room);
    io.to(room.code).emit("sync:state", playbackPayload(room));
  });

  socket.on("player:rate", (payload) => {
    const room = currentRoom(socket);
    if (!room) return;
    if (!canControl(room, socket)) return denyControl(socket);
    const rate = Number(payload?.rate);
    if (!Number.isFinite(rate) || rate < 0.25 || rate > 4) return;
    room.playback = { ...room.playback, playbackRate: rate, updatedAt: Date.now() };
    touchRoom(room);
    io.to(room.code).emit("sync:state", playbackPayload(room));
  });

  socket.on("sync:request", () => {
    const room = currentRoom(socket);
    if (!room) return;
    io.to(room.code).emit("sync:state", playbackPayload(room));
  });

  socket.on("user:buffering", (payload) => {
    const room = currentRoom(socket);
    if (!room) return;
    const user = currentUser(room, socket);
    if (!user) return;
    const buffering = Boolean(payload?.buffering);
    if (user.buffering === buffering) return;
    user.buffering = buffering;
    broadcastUsers(room);
  });

  // ---------- Control mode & host ----------

  socket.on("control:mode", (payload, ack) => {
    const reply = (data) => typeof ack === "function" && ack(data);
    const room = currentRoom(socket);
    if (!room) return reply({ ok: false, error: "Room not found." });
    if (room.hostId !== socket.data.userId) {
      return reply({ ok: false, error: "Only the host can change the control mode." });
    }
    const mode = payload?.mode === "host-only" ? "host-only" : "everyone";
    room.controlMode = mode;
    const sys = systemMessage(
      mode === "host-only"
        ? "Control mode: only the host can play, pause and seek"
        : "Control mode: everyone can play, pause and seek"
    );
    pushMessage(room, sys);
    broadcastUsers(room);
    io.to(room.code).emit("chat:new", sys);
    reply({ ok: true, mode });
  });

  socket.on("host:transfer", (payload, ack) => {
    const reply = (data) => typeof ack === "function" && ack(data);
    const room = currentRoom(socket);
    if (!room) return reply({ ok: false, error: "Room not found." });
    if (room.hostId !== socket.data.userId) {
      return reply({ ok: false, error: "Only the host can make someone else the host." });
    }
    const targetId = String(payload?.userId || "");
    const target = [...room.users.values()].find((u) => u.id === targetId);
    if (!target) return reply({ ok: false, error: "That member is no longer in the room." });
    room.hostId = target.id;
    const sys = systemMessage(`${target.name} is now the host`);
    pushMessage(room, sys);
    broadcastUsers(room);
    io.to(room.code).emit("chat:new", sys);
    reply({ ok: true });
  });

  // ---------- Change video (Drive / YouTube / direct link / stream) ----------

  socket.on("movie:change", async (payload, ack) => {
    const reply = (data) => typeof ack === "function" && ack(data);
    try {
      const room = currentRoom(socket);
      if (!room) return reply({ ok: false, error: "Room not found." });
      if (!canControl(room, socket)) {
        return reply({ ok: false, error: "Only the host can change the video while host-only mode is on." });
      }
      const user = currentUser(room, socket);
      const movie = await resolveSource(payload?.url);
      applyMovie(room, movie, `${user?.name || "Someone"} changed the video: ${movie.name}`);
      reply({ ok: true, movie });
    } catch (e) {
      if (e instanceof DriveError) return reply({ ok: false, error: e.message });
      console.error("[watch-party] movie:change error:", e);
      reply({ ok: false, error: "Could not load this video. Please check the link and try again." });
    }
  });

  // ---------- Subtitles ----------

  socket.on("subtitle:remove", (payload, ack) => {
    const reply = (data) => typeof ack === "function" && ack(data);
    const room = currentRoom(socket);
    if (!room) return reply({ ok: false, error: "Room not found." });
    if (!canControl(room, socket)) {
      return reply({ ok: false, error: "Only the host can remove subtitles while host-only mode is on." });
    }
    const subs = Array.isArray(room.subtitles) ? room.subtitles : [];
    const sub = subs.find((s) => s.id === payload?.id);
    if (!sub) return reply({ ok: false, error: "Subtitle track not found." });
    room.subtitles = subs.filter((s) => s.id !== sub.id);
    try {
      fs.rmSync(path.join(UPLOADS_DIR, room.code, "subs", sub.file), { force: true });
    } catch {}
    touchRoom(room);
    io.to(room.code).emit("subtitles:updated", { subtitles: room.subtitles });
    reply({ ok: true });
  });

  // ---------- Chat & reactions ----------

  socket.on("chat:send", (payload, ack) => {
    const reply = (data) => typeof ack === "function" && ack(data);
    const room = currentRoom(socket);
    if (!room) return reply({ ok: false, error: "Room not found." });
    const user = currentUser(room, socket);
    if (!user) return reply({ ok: false, error: "Join the room first." });
    const text = String(payload?.text || "").trim().slice(0, 1000);
    if (!text) return reply({ ok: false, error: "Message can't be empty." });

    const message = {
      id: crypto.randomUUID(),
      type: "chat",
      userId: user.id,
      name: user.name,
      color: user.color,
      text,
      ts: Date.now(),
      reactions: {},
    };
    pushMessage(room, message);
    io.to(room.code).emit("chat:new", message);
    reply({ ok: true, id: message.id });
  });

  socket.on("chat:react", (payload, ack) => {
    const reply = (data) => typeof ack === "function" && ack(data);
    const room = currentRoom(socket);
    const user = room && currentUser(room, socket);
    if (!room || !user) return reply({ ok: false, error: "Room not found." });
    const emoji = String(payload?.emoji || "");
    if (!ALLOWED_REACTIONS.includes(emoji)) return reply({ ok: false, error: "That reaction isn't supported." });
    const message = room.messages.find((m) => m.id === payload?.messageId);
    if (!message) return reply({ ok: false, error: "Message not found." });

    if (!message.reactions || typeof message.reactions !== "object") message.reactions = {};
    const list = Array.isArray(message.reactions[emoji]) ? message.reactions[emoji] : [];
    const idx = list.findIndex((u) => u.id === user.id);
    if (idx >= 0) list.splice(idx, 1);
    else list.push({ id: user.id, name: user.name });
    if (list.length) message.reactions[emoji] = list;
    else delete message.reactions[emoji];

    saveRoomsSoon();
    io.to(room.code).emit("chat:reaction", { messageId: message.id, reactions: message.reactions });
    reply({ ok: true, reactions: message.reactions });
  });

  socket.on("reaction:send", (payload) => {
    const room = currentRoom(socket);
    if (!room) return;
    const user = currentUser(room, socket);
    if (!user) return;
    const emoji = String(payload?.emoji || "");
    if (!ALLOWED_REACTIONS.includes(emoji)) return;
    io.to(room.code).emit("reaction:new", {
      id: crypto.randomUUID(),
      emoji,
      userId: user.id,
      name: user.name,
      color: user.color,
      left: 8 + Math.floor(Math.random() * 84),
      ts: Date.now(),
    });
  });

  socket.on("disconnect", () => {
    leaveCurrentRoom(socket);
    presence.delete(socket.id);
    schedulePresence();
  });
});

// ============================================================
// Start server & background cleanup
// ============================================================

loadRooms();

// Check every 5 minutes for inactive rooms (24h TTL) and remove them + their uploads
const pruneTimer = setInterval(() => pruneOldRooms(), 5 * 60 * 1000);
pruneTimer.unref?.();

function shutdown() {
  try {
    saveRoomsNow();
  } catch {}
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

server.listen(PORT, HOST, () => {
  const lanIps = Object.values(os.networkInterfaces())
    .flat()
    .filter((i) => i && i.family === "IPv4" && !i.internal)
    .map((i) => i.address);
  const hasDist = fs.existsSync(path.join(DIST_DIR, "index.html"));
  console.log(`\nWatchParty server is running`);
  console.log(`  Local:   http://localhost:${PORT}`);
  if (lanIps.length) {
    console.log(`  Network: ${lanIps.map((ip) => `http://${ip}:${PORT}`).join("   ")}`);
  }
  if (hasDist) {
    console.log(`  Serving production build from dist/ — open the link above in your browser.`);
  } else {
    console.log(`  dist/ not found — run "npm run dev" for development, or "npm run build" then "npm start".`);
  }
  console.log(`  Rooms expire after ${Math.round(ROOM_TTL_MS / 3600000)}h of inactivity · upload limit ${MAX_UPLOAD_MB} MB`);
  console.log(`  Remote friends:  cloudflared tunnel --url http://localhost:${PORT}\n`);
});

process.on("unhandledRejection", (e) => console.error("[watch-party] unhandledRejection:", e));
