// Room, users, playback state, chat messages and uploads management
// In-memory state + JSON persistence (data/rooms.json) + uploads directory.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, "..");
export const DATA_DIR = path.join(ROOT_DIR, "data");
const DATA_FILE = path.join(DATA_DIR, "rooms.json");
export const UPLOADS_DIR = path.join(ROOT_DIR, "uploads");

export const MAX_MESSAGES = 200;
export const ROOM_TTL_MS = Math.max(1, Number(process.env.ROOM_TTL_HOURS) || 24) * 60 * 60 * 1000;
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no O/0/I/1 to avoid confusion
// Warm, projection-friendly identity colors. Each one reads at 4.5:1 or better
// as text on the dark surfaces, and takes dark ink text when used as an avatar fill.
export const COLORS = [
  "#f2a65a", "#7fc8b0", "#8fb8f2", "#f0908a", "#d9b36c",
  "#b9a7f0", "#6cc6d6", "#e9a0b4", "#a8cf7e", "#e6b07a",
];

/** @type {Map<string, any>} */
export const rooms = new Map();
let saveTimer = null;

export function normalizeCode(code) {
  return String(code || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10);
}

export function hashPassword(code, password) {
  return crypto.createHash("sha256").update(`${code}:${password}`).digest("hex");
}

export function colorForUser(userId) {
  let h = 0;
  const s = String(userId || "");
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return COLORS[h % COLORS.length];
}

export function generateCode() {
  for (let attempt = 0; attempt < 50; attempt++) {
    let code = "";
    const bytes = crypto.randomBytes(6);
    for (let i = 0; i < 6; i++) code += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
    if (!rooms.has(code)) return code;
  }
  return crypto.randomBytes(4).toString("hex").toUpperCase();
}

// ---------- Upload folder helpers ----------

export function roomUploadsDir(code) {
  return path.join(UPLOADS_DIR, normalizeCode(code));
}

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function ensureRoomUploadsDir(code) {
  return ensureDir(roomUploadsDir(code));
}

export function removeRoomUploads(code) {
  try {
    fs.rmSync(roomUploadsDir(code), { recursive: true, force: true });
  } catch (e) {
    console.error("[watch-party] could not remove uploads for room", code, e.message);
  }
}

/** Delete upload folders whose room no longer exists (after restart/prune). */
export function reconcileUploads() {
  try {
    if (!fs.existsSync(UPLOADS_DIR)) return;
    for (const entry of fs.readdirSync(UPLOADS_DIR, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (!rooms.has(normalizeCode(entry.name))) {
        fs.rmSync(path.join(UPLOADS_DIR, entry.name), { recursive: true, force: true });
      }
    }
  } catch (e) {
    console.error("[watch-party] uploads reconcile failed:", e.message);
  }
}

// ---------- Rooms ----------

export function createRoom({ password } = {}) {
  const code = generateCode();
  const now = Date.now();
  const room = {
    code,
    createdAt: now,
    lastActivity: now,
    passwordHash: password ? hashPassword(code, password) : null,
    movie: null,
    subtitles: [],
    playback: { isPlaying: false, currentTime: 0, playbackRate: 1, updatedAt: now },
    hostId: null,
    controlMode: "everyone", // default: everyone can play/pause/seek
    users: new Map(),
    tokens: new Map(), // member token -> { socketId, userId } (never persisted)
    messages: [],
  };
  rooms.set(code, room);
  saveRoomsNow();
  return room;
}

export function getRoom(code) {
  return rooms.get(normalizeCode(code)) || null;
}

export function playbackPayload(room) {
  return { ...room.playback, serverTime: Date.now() };
}

/** Presence status for a room member: buffering > away (idle/hidden tab) > online. */
export function userStatus(user) {
  if (user.buffering) return "buffering";
  if (user.idle) return "away";
  return "online";
}

export function usersList(room) {
  return [...room.users.values()].map((u) => ({
    id: u.id,
    name: u.name,
    color: u.color,
    isHost: u.id === room.hostId,
    buffering: Boolean(u.buffering),
    idle: Boolean(u.idle),
    status: userStatus(u),
    since: u.since || null,
  }));
}

/**
 * Public-safe presence for people watching a room before joining (gate screen,
 * roster on the invite page). Names are hidden for password-protected rooms.
 */
export function publicRoomPresence(room) {
  const users = usersList(room);
  return {
    code: room.code,
    online: users.length,
    active: users.filter((u) => u.status === "online").length,
    hasPassword: Boolean(room.passwordHash),
    users: room.passwordHash
      ? []
      : users.map((u) => ({ name: u.name, color: u.color, isHost: u.isHost, status: u.status })),
  };
}

export function roomSnapshot(room) {
  return {
    code: room.code,
    movie: room.movie,
    subtitles: room.subtitles || [],
    playback: playbackPayload(room),
    controlMode: room.controlMode,
    hostId: room.hostId,
    users: usersList(room),
    messages: room.messages,
    expiresAt: (room.lastActivity || Date.now()) + ROOM_TTL_MS,
    ttlHours: Math.round(ROOM_TTL_MS / 3600000),
  };
}

export function systemMessage(text) {
  return {
    id: crypto.randomUUID(),
    type: "system",
    text,
    ts: Date.now(),
  };
}

export function pushMessage(room, message) {
  room.messages.push(message);
  if (room.messages.length > MAX_MESSAGES) {
    room.messages.splice(0, room.messages.length - MAX_MESSAGES);
  }
  room.lastActivity = Date.now();
  saveRoomsSoon();
}

export function touchRoom(room) {
  room.lastActivity = Date.now();
  saveRoomsSoon();
}

// ---------- Member tokens (for REST uploads) ----------

export function issueMemberToken(room, socketId, userId) {
  if (!room.tokens) room.tokens = new Map();
  const token = crypto.randomBytes(24).toString("hex");
  room.tokens.set(token, { socketId, userId });
  return token;
}

export function memberFromToken(room, token) {
  if (!room?.tokens || !token) return null;
  return room.tokens.get(String(token)) || null;
}

export function revokeTokensForSocket(room, socketId) {
  if (!room?.tokens) return;
  for (const [token, info] of room.tokens) {
    if (info.socketId === socketId) room.tokens.delete(token);
  }
}

// ---------- Persistence ----------

function serializeRoom(room) {
  return {
    code: room.code,
    createdAt: room.createdAt,
    lastActivity: room.lastActivity,
    passwordHash: room.passwordHash,
    movie: room.movie,
    subtitles: room.subtitles || [],
    playback: room.playback,
    controlMode: room.controlMode,
    messages: room.messages,
  };
}

function persistNow() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const out = {};
    for (const room of rooms.values()) {
      if (room.movie || room.subtitles?.length || room.messages.length > 0) {
        out[room.code] = serializeRoom(room);
      }
    }
    fs.writeFileSync(DATA_FILE, JSON.stringify(out), "utf8");
  } catch (e) {
    console.error("[watch-party] could not save rooms:", e.message);
  }
}

export function saveRoomsNow() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  persistNow();
}

export function saveRoomsSoon() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    persistNow();
  }, 400);
  if (typeof saveTimer.unref === "function") saveTimer.unref();
}

export function loadRooms() {
  try {
    if (!fs.existsSync(DATA_FILE)) return;
    const raw = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
    for (const [code, r] of Object.entries(raw || {})) {
      if (!r || typeof r !== "object") continue;
      rooms.set(code, {
        code,
        createdAt: r.createdAt || Date.now(),
        lastActivity: r.lastActivity || Date.now(),
        passwordHash: r.passwordHash || null,
        movie: r.movie || null,
        subtitles: Array.isArray(r.subtitles) ? r.subtitles : [],
        playback: {
          isPlaying: false,
          currentTime: Number(r.playback?.currentTime) || 0,
          playbackRate: Number(r.playback?.playbackRate) || 1,
          updatedAt: Date.now(),
        },
        hostId: null,
        controlMode: r.controlMode === "host-only" ? "host-only" : "everyone",
        users: new Map(),
        tokens: new Map(),
        messages: Array.isArray(r.messages) ? r.messages.slice(-MAX_MESSAGES) : [],
      });
    }
    console.log(`[watch-party] loaded ${rooms.size} saved room(s)`);
  } catch (e) {
    console.error("[watch-party] could not load rooms:", e.message);
  }
  pruneOldRooms();
  reconcileUploads();
}

/**
 * Delete rooms (and their uploaded files) that have been inactive for 24h (ROOM_TTL_MS)
 * and have no connected users. Returns the list of removed room codes.
 */
export function pruneOldRooms(now = Date.now()) {
  const removed = [];
  for (const [code, room] of rooms) {
    const inactive = room.users.size === 0 && now - (room.lastActivity || 0) > ROOM_TTL_MS;
    if (inactive) {
      rooms.delete(code);
      removeRoomUploads(code);
      removed.push(code);
    }
  }
  if (removed.length) {
    persistNow();
    console.log(`[watch-party] pruned ${removed.length} inactive room(s) after ${Math.round(ROOM_TTL_MS / 3600000)}h: ${removed.join(", ")}`);
  }
  return removed;
}

/** Next expiry time (ms epoch) for a room — used for UI display. */
export function roomExpiresAt(room) {
  return (room.lastActivity || Date.now()) + ROOM_TTL_MS;
}
