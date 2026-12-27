// রুম, ইউজার, প্লেব্যাক স্টেট ও চ্যাট ম্যানেজমেন্ট (in-memory + JSON ফাইলে সেভ)

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, "..", "data");
const DATA_FILE = path.join(DATA_DIR, "rooms.json");

export const MAX_MESSAGES = 200;
const ROOM_TTL_MS = 24 * 60 * 60 * 1000; // ২৪ ঘণ্টা খালি পড়ে থাকলে মুছে যাবে
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // O, 0, I, 1 বাদ (বিভ্রান্তি এড়াতে)
export const COLORS = [
  "#f472b6", "#60a5fa", "#34d399", "#fbbf24", "#a78bfa",
  "#fb7185", "#22d3ee", "#f97316", "#4ade80", "#e879f9",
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

export function createRoom({ password } = {}) {
  const code = generateCode();
  const room = {
    code,
    createdAt: Date.now(),
    lastActivity: Date.now(),
    passwordHash: password ? hashPassword(code, password) : null,
    movie: null,
    playback: { isPlaying: false, currentTime: 0, playbackRate: 1, updatedAt: Date.now() },
    hostId: null,
    controlMode: "everyone", // ডিফল্ট: সবাই play/pause/seek করতে পারবে
    users: new Map(),
    messages: [],
  };
  rooms.set(code, room);
  saveRoomsSoon();
  return room;
}

export function getRoom(code) {
  return rooms.get(normalizeCode(code)) || null;
}

export function playbackPayload(room) {
  return { ...room.playback, serverTime: Date.now() };
}

export function usersList(room) {
  return [...room.users.values()].map((u) => ({
    id: u.id,
    name: u.name,
    color: u.color,
    isHost: u.id === room.hostId,
    buffering: Boolean(u.buffering),
  }));
}

export function roomSnapshot(room) {
  return {
    code: room.code,
    movie: room.movie,
    playback: playbackPayload(room),
    controlMode: room.controlMode,
    hostId: room.hostId,
    users: usersList(room),
    messages: room.messages,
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

function serializeRoom(room) {
  return {
    code: room.code,
    createdAt: room.createdAt,
    lastActivity: room.lastActivity,
    passwordHash: room.passwordHash,
    movie: room.movie,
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
      // শুধু meaningful রুম সেভ করি (মুভি বা মেসেজ আছে)
      if (room.movie || room.messages.length > 0) out[room.code] = serializeRoom(room);
    }
    fs.writeFileSync(DATA_FILE, JSON.stringify(out), "utf8");
  } catch (e) {
    console.error("[watch-party] rooms সেভ করা যায়নি:", e.message);
  }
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
        playback: {
          isPlaying: false,
          currentTime: Number(r.playback?.currentTime) || 0,
          playbackRate: Number(r.playback?.playbackRate) || 1,
          updatedAt: Date.now(),
        },
        hostId: null,
        controlMode: r.controlMode === "host-only" ? "host-only" : "everyone",
        users: new Map(),
        messages: Array.isArray(r.messages) ? r.messages.slice(-MAX_MESSAGES) : [],
      });
    }
    console.log(`[watch-party] ${rooms.size} টি পুরনো রুম লোড হয়েছে`);
  } catch (e) {
    console.error("[watch-party] rooms লোড করা যায়নি:", e.message);
  }
}

export function pruneOldRooms() {
  const now = Date.now();
  for (const [code, room] of rooms) {
    if (room.users.size === 0 && now - room.lastActivity > ROOM_TTL_MS) {
      rooms.delete(code);
    }
  }
  saveRoomsSoon();
}

setInterval(pruneOldRooms, 60 * 60 * 1000).unref?.();
