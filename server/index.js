// Watch Party – Express + Socket.IO সার্ভার
// 같은 সার্ভার থেকেই Drive স্ট্রিমিং প্রক্সি, রুম API ও রিয়েল-টাইম সিঙ্ক/চ্যাট চলে।

import express from "express";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { Readable } from "node:stream";
import { Server } from "socket.io";

import {
  DriveError,
  parseInput,
  getInfo,
  fetchDownload,
  resolveMovie,
  filenameFromDisposition,
  mimeOf,
} from "./drive.js";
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
  roomSnapshot,
  systemMessage,
  pushMessage,
  touchRoom,
  saveRoomsSoon,
} from "./rooms.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const DIST_DIR = path.join(ROOT_DIR, "dist");

const PORT = Number(process.env.PORT) || 3001;
const HOST = process.env.HOST || "0.0.0.0";

const ALLOWED_REACTIONS = ["👍", "❤️", "😂", "😮", "😭", "🔥", "🎉", "👏"];

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: true, methods: ["GET", "POST"] },
  maxHttpBufferSize: 100_000,
});

app.disable("x-powered-by");
app.use(express.json({ limit: "100kb" }));

// CORS (বাইরের যেকোনো সাইট থেকেও API কল করা যাবে)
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
  res.status(status).json({ ok: false, error: { message, status } });
}

// ---------- REST API ----------

app.get("/api/health", (req, res) => {
  res.json({
    ok: true,
    data: {
      status: "online",
      name: "Watch Party",
      version: "1.0.0",
      rooms: rooms.size,
      uptime_sec: Math.round(process.uptime()),
    },
  });
});

// রুম তৈরি
app.post("/api/rooms", async (req, res) => {
  try {
    const body = req.body || {};
    let password = body.password ? String(body.password).trim() : "";
    if (password.length > 60) return fail(res, "পাসওয়ার্ড ৬০ অক্ষরের বেশি হতে পারবে না।", 400);

    let movie = null;
    if (body.movieUrl && String(body.movieUrl).trim()) {
      movie = await resolveMovie(body.movieUrl);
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
    fail(res, "রুম তৈরি করা যায়নি। আবার চেষ্টা করুন।", 500);
  }
});

// রুমের সংক্ষিপ্ত তথ্য (জয়েন করার আগে দেখার জন্য)
app.get("/api/rooms/:code", (req, res) => {
  const room = getRoom(req.params.code);
  if (!room) return fail(res, "রুম পাওয়া যায়নি। কোডটি আবার দেখে নিন।", 404);
  res.json({
    ok: true,
    data: {
      code: room.code,
      exists: true,
      hasPassword: Boolean(room.passwordHash),
      online: room.users.size,
      movie: room.movie ? { name: room.movie.name, thumbnail: room.movie.thumbnail } : null,
    },
  });
});

// ফাইল/ফোল্ডারের মেটাডেটা
app.get("/api/drive/info", async (req, res) => {
  try {
    const raw = req.query.url || req.query.link || req.query.id || "";
    const p = parseInput(String(raw));
    if (!p) return fail(res, "সঠিক Google Drive লিংক বা ফাইল ID দিন।", 400);
    const info = await getInfo(p);
    res.json({ ok: true, data: info });
  } catch (e) {
    if (e instanceof DriveError) return fail(res, e.message, e.status);
    console.error("[watch-party] drive info error:", e);
    fail(res, "Google Drive-এর সাথে কথা বলার সময় সমস্যা হয়েছে।", 502);
  }
});

// ভিডিও/ফাইল স্ট্রিমিং (Range সাপোর্টসহ)
app.get("/api/drive/stream", async (req, res) => {
  try {
    const raw = req.query.url || req.query.link || req.query.id || "";
    const p = parseInput(String(raw));
    if (!p) return fail(res, "সঠিক Google Drive লিংক বা ফাইল ID দিন।", 400);
    if (p.hint === "folder") {
      return fail(res, "এটি ফোল্ডার লিংক। ভিডিও ফাইলের লিংক দিন।", 400);
    }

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
          ? "ফাইল পাওয়া যায়নি, ডিলিট হয়েছে, অথবা পাবলিকভাবে শেয়ার করা নেই।"
          : status === 403
            ? "ফাইলটি প্রাইভেট বা ডাউনলোড সীমাবদ্ধ।"
            : "Google ফাইলটি ফেরত দেয়নি। এটি কোটা-লিমিটেড হতে পারে।";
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
    if (!res.headersSent) {
      fail(res, "স্ট্রিম করার সময় সমস্যা হয়েছে। আবার চেষ্টা করুন।", 502);
    } else {
      try {
        res.destroy();
      } catch {}
    }
  }
});

// প্রোডাকশন বিল্ড (dist/) থাকলে সার্ভ করি
if (fs.existsSync(path.join(DIST_DIR, "index.html"))) {
  app.use(express.static(DIST_DIR, { index: false }));
  app.get("*", (req, res, next) => {
    if (req.path.startsWith("/api") || req.path.startsWith("/socket.io")) return next();
    res.sendFile(path.join(DIST_DIR, "index.html"));
  });
}

// অজানা API রুট
app.use("/api", (req, res) => {
  fail(res, "রুটটি পাওয়া যায়নি।", 404);
});

// Express এরর হ্যান্ডলার
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err?.type === "entity.parse.failed") return fail(res, "JSON বডি সঠিক নয়।", 400);
  console.error("[watch-party] express error:", err);
  fail(res, "সার্ভারে সমস্যা হয়েছে।", 500);
});

// ---------- Socket.IO: রুম, সিঙ্ক ও চ্যাট ----------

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
  socket.emit("room:error", { message: "এখন শুধু হোস্ট প্লে/পজ/সিক নিয়ন্ত্রণ করতে পারবেন।" });
}

function broadcastUsers(room) {
  io.to(room.code).emit("users:updated", {
    users: usersList(room),
    hostId: room.hostId,
    controlMode: room.controlMode,
  });
}

function leaveCurrentRoom(socket) {
  const code = socket.data.roomCode;
  if (!code) return;
  const room = rooms.get(code);
  socket.data.roomCode = null;
  socket.leave(code);
  if (!room) return;
  const user = room.users.get(socket.id);
  if (!user) return;
  room.users.delete(socket.id);
  room.lastActivity = Date.now();

  // হোস্ট চলে গেলে পরের জনকে হোস্ট করি
  if (room.hostId === user.id && ![...room.users.values()].some((u) => u.id === user.id)) {
    const next = room.users.values().next().value;
    room.hostId = next ? next.id : null;
    if (next) {
      const sys = systemMessage(`${next.name} এখন হোস্ট`);
      pushMessage(room, sys);
      io.to(code).emit("chat:new", sys);
    }
  }

  const sys = systemMessage(`${user.name} রুম ছেড়ে দিয়েছে`);
  pushMessage(room, sys);
  broadcastUsers(room);
  io.to(code).emit("chat:new", sys);
  saveRoomsSoon();
}

io.on("connection", (socket) => {
  // রুমে জয়েন
  socket.on("room:join", (payload, ack) => {
    const reply = (data) => typeof ack === "function" && ack(data);
    try {
      const code = normalizeCode(payload?.code);
      const room = rooms.get(code);
      if (!room) return reply({ ok: false, error: "রুম পাওয়া যায়নি। কোডটি আবার দেখে নিন।" });

      if (room.passwordHash) {
        const pass = String(payload?.password || "");
        if (hashPassword(code, pass) !== room.passwordHash) {
          return reply({ ok: false, needPassword: true, error: "পাসওয়ার্ড ভুল হয়েছে।" });
        }
      }

      let name = String(payload?.name || "").trim().replace(/\s+/g, " ").slice(0, 30);
      if (!name) name = "অতিথি";
      const userId = String(payload?.userId || crypto.randomUUID()).slice(0, 80);

      // অন্য রুমে থাকলে আগে সেটা ছেড়ে দাও
      if (socket.data.roomCode && socket.data.roomCode !== code) leaveCurrentRoom(socket);
      if (room.users.has(socket.id)) room.users.delete(socket.id);

      const user = { id: userId, name, color: colorForUser(userId), buffering: false };
      room.users.set(socket.id, user);
      socket.join(code);
      socket.data.roomCode = code;
      socket.data.userId = userId;

      const hostHere = [...room.users.values()].some((u) => u.id === room.hostId);
      if (!room.hostId || !hostHere) room.hostId = userId;

      room.lastActivity = Date.now();
      const sys = systemMessage(`${name} রুমে যোগ দিয়েছে`);
      pushMessage(room, sys);

      reply({
        ok: true,
        you: { id: userId, name, color: user.color, isHost: room.hostId === userId },
        state: roomSnapshot(room),
      });
      broadcastUsers(room);
      socket.to(code).emit("chat:new", sys);
      saveRoomsSoon();
    } catch (e) {
      console.error("[watch-party] join error:", e);
      reply({ ok: false, error: "রুমে যোগ দেওয়া যায়নি।" });
    }
  });

  socket.on("room:leave", (ack) => {
    leaveCurrentRoom(socket);
    if (typeof ack === "function") ack({ ok: true });
  });

  // প্লেব্যাক সিঙ্ক ইভেন্ট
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

  // কন্ট্রোল মোড: সবাই নাকি শুধু হোস্ট
  socket.on("control:mode", (payload, ack) => {
    const reply = (data) => typeof ack === "function" && ack(data);
    const room = currentRoom(socket);
    if (!room) return reply({ ok: false, error: "রুম পাওয়া যায়নি।" });
    if (room.hostId !== socket.data.userId) {
      return reply({ ok: false, error: "শুধু হোস্ট নিয়ন্ত্রণ মোড বদলাতে পারবেন।" });
    }
    const mode = payload?.mode === "host-only" ? "host-only" : "everyone";
    room.controlMode = mode;
    const sys = systemMessage(
      mode === "host-only"
        ? "নিয়ন্ত্রণ মোড: এখন শুধু হোস্ট প্লে/পজ/সিক করতে পারবেন"
        : "নিয়ন্ত্রণ মোড: এখন সবাই প্লে/পজ/সিক করতে পারবেন"
    );
    pushMessage(room, sys);
    broadcastUsers(room);
    io.to(room.code).emit("chat:new", sys);
    reply({ ok: true, mode });
  });

  // হোস্ট বদলানো
  socket.on("host:transfer", (payload, ack) => {
    const reply = (data) => typeof ack === "function" && ack(data);
    const room = currentRoom(socket);
    if (!room) return reply({ ok: false, error: "রুম পাওয়া যায়নি।" });
    if (room.hostId !== socket.data.userId) {
      return reply({ ok: false, error: "শুধু হোস্ট অন্যকে হোস্ট বানাতে পারবেন।" });
    }
    const targetId = String(payload?.userId || "");
    const target = [...room.users.values()].find((u) => u.id === targetId);
    if (!target) return reply({ ok: false, error: "সদস্যটি এখন রুমে নেই।" });
    room.hostId = target.id;
    const sys = systemMessage(`${target.name} এখন হোস্ট`);
    pushMessage(room, sys);
    broadcastUsers(room);
    io.to(room.code).emit("chat:new", sys);
    reply({ ok: true });
  });

  // মুভি বদলানো / সেট করা
  socket.on("movie:change", async (payload, ack) => {
    const reply = (data) => typeof ack === "function" && ack(data);
    try {
      const room = currentRoom(socket);
      if (!room) return reply({ ok: false, error: "রুম পাওয়া যায়নি।" });
      if (!canControl(room, socket)) {
        return reply({ ok: false, error: "শুধু হোস্ট মুভি বদলাতে পারবেন।" });
      }
      const user = currentUser(room, socket);
      const movie = await resolveMovie(payload?.url);
      room.movie = movie;
      room.playback = { isPlaying: false, currentTime: 0, playbackRate: 1, updatedAt: Date.now() };
      room.lastActivity = Date.now();
      const sys = systemMessage(`${user?.name || "কেউ"} নতুন মুভি সেট করেছে: ${movie.name}`);
      pushMessage(room, sys);
      io.to(room.code).emit("movie:changed", { movie, playback: playbackPayload(room) });
      io.to(room.code).emit("chat:new", sys);
      saveRoomsSoon();
      reply({ ok: true, movie });
    } catch (e) {
      if (e instanceof DriveError) return reply({ ok: false, error: e.message });
      console.error("[watch-party] movie:change error:", e);
      reply({ ok: false, error: "মুভি সেট করা যায়নি। লিংকটি আবার দেখে নিন।" });
    }
  });

  // চ্যাট
  socket.on("chat:send", (payload, ack) => {
    const reply = (data) => typeof ack === "function" && ack(data);
    const room = currentRoom(socket);
    if (!room) return reply({ ok: false, error: "রুম পাওয়া যায়নি।" });
    const user = currentUser(room, socket);
    if (!user) return reply({ ok: false, error: "আগে রুমে জয়েন করুন।" });
    const text = String(payload?.text || "").trim().slice(0, 1000);
    if (!text) return reply({ ok: false, error: "মেসেজ খালি রাখা যাবে না।" });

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

  // মেসেজে ইমোজি রিঅ্যাকশন (টগল)
  socket.on("chat:react", (payload, ack) => {
    const reply = (data) => typeof ack === "function" && ack(data);
    const room = currentRoom(socket);
    const user = room && currentUser(room, socket);
    if (!room || !user) return reply({ ok: false, error: "রুম পাওয়া যায়নি।" });
    const emoji = String(payload?.emoji || "");
    if (!ALLOWED_REACTIONS.includes(emoji)) return reply({ ok: false, error: "ইমোজিটি সাপোর্টেড নয়।" });
    const message = room.messages.find((m) => m.id === payload?.messageId);
    if (!message) return reply({ ok: false, error: "মেসেজটি পাওয়া যায়নি।" });

    if (!message.reactions || typeof message.reactions !== "object") message.reactions = {};
    const list = Array.isArray(message.reactions[emoji]) ? message.reactions[emoji] : [];
    const idx = list.findIndex((u) => u.id === user.id);
    if (idx >= 0) list.splice(idx, 1);
    else list.push({ id: user.id, name: user.name });
    if (list.length) message.reactions[emoji] = list;
    else delete message.reactions[emoji];

    saveRoomsSoon();
    io.to(room.code).emit("chat:reaction", {
      messageId: message.id,
      reactions: message.reactions,
    });
    reply({ ok: true, reactions: message.reactions });
  });

  // ভাসমান ইমোজি রিঅ্যাকশন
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
  });
});

// ---------- সার্ভার চালু ----------

loadRooms();

server.listen(PORT, HOST, () => {
  const lanIps = Object.values(os.networkInterfaces())
    .flat()
    .filter((i) => i && i.family === "IPv4" && !i.internal)
    .map((i) => i.address);
  const hasDist = fs.existsSync(path.join(DIST_DIR, "index.html"));
  console.log(`\n🎬 Watch Party সার্ভার চলছে`);
  console.log(`   লোকাল:  http://localhost:${PORT}`);
  if (lanIps.length) {
    console.log(`   LAN:    ${lanIps.map((ip) => `http://${ip}:${PORT}`).join("   ")}`);
  }
  if (hasDist) {
    console.log(`   প্রোডাকশন বিল্ড (dist/) সার্ভ হচ্ছে — ব্রাউজারে উপরের লিংক খুলুন।`);
  } else {
    console.log(`   ⚠️  dist/ পাওয়া যায়নি — ফ্রন্টএন্ডের জন্য \`npm run dev\` চালান, অথবা \`npm run build\` করে আবার \`npm start\`।`);
  }
  console.log(`   রিমোট বন্ধুর জন্য টানেল:  cloudflared tunnel --url http://localhost:${PORT}\n`);
});

process.on("unhandledRejection", (e) => console.error("[watch-party] unhandledRejection:", e));
