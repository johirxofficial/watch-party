// WatchParty v2 — backend smoke test
// Usage:  npm start   (in one terminal)   then   npm run smoke
// Or against another server:  BASE_URL=http://localhost:3001 npm run smoke
//
// The test creates temporary rooms and uploads on the target server and does not
// delete existing rooms. The 24h auto-delete test runs in an isolated temp copy
// of the server so it never touches real data.

import { io } from "socket.io-client";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { fileURLToPath } from "node:url";

const BASE = process.env.BASE_URL || "http://localhost:3001";
const PROJECT_ROOT = fileURLToPath(new URL("..", import.meta.url));

const SAMPLE_DRIVE_FILE = "0B9P1L--7Wd2vU3VUVlFnbTgtS2c"; // public sample file from google-drive-api (spam.txt)
const SAMPLE_DRIVE_FOLDER = "15uNXeRBIhVvZJhI4yTw4IsStMhUaaxl";
const YT_ID = "dQw4w9WgXcQ";
const YT_URL = `https://www.youtube.com/watch?v=${YT_ID}`;
const DIRECT_MP4 = "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4";
const HLS_STREAM = "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8";

let pass = 0;
let fail = 0;
function check(name, cond, extra = "") {
  if (cond) {
    pass++;
    console.log(`  ✅ ${name}`);
  } else {
    fail++;
    console.error(`  ❌ ${name}${extra ? ` — ${extra}` : ""}`);
  }
}
function skip(name, why = "") {
  console.log(`  ⚠️  SKIP: ${name}${why ? ` — ${why}` : ""}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function connectClient(base = BASE) {
  return new Promise((resolve, reject) => {
    const s = io(base, { transports: ["websocket"], timeout: 6000, reconnection: false });
    const t = setTimeout(() => reject(new Error("connect timeout")), 7000);
    s.on("connect", () => {
      clearTimeout(t);
      resolve(s);
    });
    s.on("connect_error", (e) => {
      clearTimeout(t);
      reject(e);
    });
  });
}

function emitAck(socket, event, payload, timeout = 15000) {
  return new Promise((resolve) => {
    let done = false;
    const t = setTimeout(() => {
      if (!done) {
        done = true;
        resolve({ ok: false, timeout: true });
      }
    }, timeout);
    socket.emit(event, payload, (res) => {
      if (!done) {
        done = true;
        clearTimeout(t);
        resolve(res);
      }
    });
  });
}

function waitFor(socket, event, predicate = () => true, timeout = 5000) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      resolve(null);
    }, timeout);
    function handler(data) {
      let ok = false;
      try {
        ok = predicate(data);
      } catch {}
      if (!ok) return;
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(data);
    }
    socket.on(event, handler);
  });
}

async function getJson(url, opts) {
  try {
    const r = await fetch(url, opts);
    const text = await r.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {}
    return { status: r.status, ok: r.ok, json, text, headers: r.headers };
  } catch (e) {
    return { status: 0, ok: false, json: null, text: "", error: e.message, headers: new Headers() };
  }
}

async function uploadVideo(base, code, token, name, buf) {
  const headers = { "Content-Type": "application/octet-stream" };
  if (token) headers["x-member-token"] = token;
  return getJson(`${base}/api/upload/video?room=${encodeURIComponent(code)}&name=${encodeURIComponent(name)}`, {
    method: "POST",
    headers,
    body: buf,
  });
}

async function uploadSubtitle(base, code, token, name, text) {
  const headers = { "Content-Type": "application/octet-stream" };
  if (token) headers["x-member-token"] = token;
  return getJson(`${base}/api/upload/subtitle?room=${encodeURIComponent(code)}&name=${encodeURIComponent(name)}`, {
    method: "POST",
    headers,
    body: Buffer.from(text, "utf8"),
  });
}

// Deterministic fixture bytes (not a real video, but upload/serve/range logic doesn't care)
function makeFixture(size, seed) {
  const buf = Buffer.alloc(size);
  for (let i = 0; i < size; i++) buf[i] = (i * 31 + seed * 17 + (i >> 8)) & 0xff;
  return buf;
}

const SRT_SAMPLE = `1
00:00:01,000 --> 00:00:03,500
Hello from the test suite!

2
00:00:04,000 --> 00:00:06,250
Second line
continues here.
`;

const VTT_SAMPLE = `WEBVTT

00:00:00.500 --> 00:00:02.000
Already WebVTT.
`;

// ============================================================

async function main() {
  console.log(`\n🎬 WatchParty smoke test — ${BASE}\n`);

  // ---------- 1. Health & static ----------
  console.log("1) Health check & static frontend");
  const health = await getJson(`${BASE}/api/health`);
  check(
    "GET /api/health succeeds with v2 info",
    health.json?.ok === true &&
      health.json?.data?.status === "online" &&
      health.json?.data?.version === "2.0.0" &&
      health.json?.data?.room_ttl_hours === 24 &&
      Number(health.json?.data?.max_upload_mb) > 0,
    JSON.stringify(health.json)
  );
  const versionMajor = Number(String(health.json?.data?.version || "0").split(".")[0]);
  if (versionMajor < 2) throw new Error("The running server is not v2 — restart it before running this test.");

  const home = await getJson(`${BASE}/`);
  const hasDist = home.status === 200 && /<html/i.test(home.text);
  if (hasDist) {
    check("GET / serves the built app (English, WatchParty)", /lang="en"/i.test(home.text) && /WatchParty/i.test(home.text));
    const spa = await getJson(`${BASE}/room/ABC234`);
    check("SPA fallback serves index.html for /room/:code", spa.status === 200 && /<div id="root">/i.test(spa.text));
  } else {
    skip("Static frontend checks", "dist/ not built or server started in dev mode");
  }
  const notFound = await getJson(`${BASE}/api/does-not-exist`);
  check("Unknown /api route returns 404 JSON", notFound.status === 404 && notFound.json?.ok === false);
  const badJson = await getJson(`${BASE}/api/rooms`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{oops",
  });
  check("Malformed JSON body returns 400", badJson.status === 400 && badJson.json?.ok === false);

  // ---------- 2. Google Drive proxy ----------
  console.log("\n2) Google Drive proxy (/api/drive/info & /api/drive/stream)");
  const info = await getJson(`${BASE}/api/drive/info?url=${encodeURIComponent(SAMPLE_DRIVE_FILE)}`);
  const driveReachable = info.json?.ok === true;
  check(
    "Public file info returns name/size",
    driveReachable && info.json.data.id === SAMPLE_DRIVE_FILE && !info.json.data.is_folder,
    JSON.stringify(info.json?.error || "")
  );
  if (driveReachable) {
    console.log(`     → name: ${info.json.data.name}, size: ${info.json.data.size_human}, MIME: ${info.json.data.mime_type}`);
    const streamRes = await fetch(`${BASE}/api/drive/stream?url=${encodeURIComponent(SAMPLE_DRIVE_FILE)}`, {
      headers: { Range: "bytes=0-3" },
    });
    const buf = Buffer.from(await streamRes.arrayBuffer());
    check(
      "Range request returns 206 Partial Content (needed for seeking)",
      streamRes.status === 206 && Boolean(streamRes.headers.get("content-range")),
      `status=${streamRes.status} content-range=${streamRes.headers.get("content-range")}`
    );
    check("Stream body is delivered (4 bytes)", buf.length === 4, `got ${buf.length} bytes`);
  } else {
    skip("Drive stream checks", "Google Drive unreachable or sample file no longer public");
  }
  const badFolder = await getJson(`${BASE}/api/drive/stream?url=${encodeURIComponent("https://drive.google.com/drive/folders/" + SAMPLE_DRIVE_FOLDER)}`);
  check("Folder link on the stream endpoint returns 400", badFolder.status === 400 && badFolder.json?.ok === false);

  // ---------- 3. Room creation & password ----------
  console.log("\n3) Room creation, password & initial movie");
  const created = await getJson(`${BASE}/api/rooms`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: "1234", movieUrl: YT_URL }),
  });
  const code = created.json?.data?.code;
  check("POST /api/rooms creates a room", created.json?.ok === true && typeof code === "string" && code.length >= 4);
  check(
    "Room created with a YouTube link resolves the movie",
    created.json?.data?.movie?.kind === "youtube" && created.json?.data?.movie?.id === YT_ID
  );
  if (!code) throw new Error("Cannot continue without a room code");

  const roomInfo = await getJson(`${BASE}/api/rooms/${code}`);
  check(
    "GET /api/rooms/:code shows password protection and the movie",
    roomInfo.json?.ok === true && roomInfo.json?.data?.hasPassword === true && roomInfo.json?.data?.movie?.name
  );
  const missingRoom = await getJson(`${BASE}/api/rooms/ZZZZZZ`);
  check("Unknown room returns 404", missingRoom.status === 404 && missingRoom.json?.ok === false);
  const badMovieCreate = await getJson(`${BASE}/api/rooms`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ movieUrl: "https://drive.google.com/drive/folders/" + SAMPLE_DRIVE_FOLDER }),
  });
  check("Creating a room with a Drive folder link is rejected", badMovieCreate.json?.ok === false && /folder/i.test(badMovieCreate.json?.error?.message || ""));

  const c1 = await connectClient();
  const c2 = await connectClient();

  const wrongPass = await emitAck(c1, "room:join", { code, name: "Alex", password: "wrong", userId: "user-1" });
  check("Wrong password cannot join", wrongPass?.ok === false && wrongPass?.needPassword === true);

  // ---------- 4. Joining ----------
  console.log("\n4) Two members join; host assignment & tokens");
  const join1 = await emitAck(c1, "room:join", { code, name: "Alex", password: "1234", userId: "user-1" });
  check("First member joins and becomes host", join1?.ok === true && join1?.you?.isHost === true);
  check("Default control mode is 'everyone'", join1?.state?.controlMode === "everyone");
  check(
    "Snapshot includes subtitles, ttlHours, expiresAt and a current movie",
    Array.isArray(join1?.state?.subtitles) &&
      join1?.state?.ttlHours === 24 &&
      Number(join1?.state?.expiresAt) > Date.now() &&
      join1?.state?.movie?.kind === "youtube"
  );
  check("Join ack returns a member token (for uploads)", typeof join1?.you?.token === "string" && join1.you.token.length >= 32);
  const token1 = join1?.you?.token;

  const join2Users = waitFor(c1, "users:updated", (u) => u.users?.length === 2);
  const join2Msg = waitFor(c1, "chat:new", (m) => m.type === "system" && /Karim joined the room/.test(m.text || ""));
  const join2 = await emitAck(c2, "room:join", { code, name: "Karim", password: "1234", userId: "user-2" });
  check("Second member joins (not host)", join2?.ok === true && join2?.you?.isHost === false);
  const token2 = join2?.you?.token;
  const usersAfterJoin = await join2Users;
  check(
    "First member receives users:updated with 2 people, hostId and controlMode",
    usersAfterJoin?.users?.length === 2 && usersAfterJoin?.hostId === "user-1" && usersAfterJoin?.controlMode === "everyone"
  );
  check("Others receive an English 'joined the room' system message", Boolean(await join2Msg));

  // ---------- 5. Playback sync ----------
  console.log("\n5) Playback sync (play / advancing clock / seek / rate / pause / sync:request)");
  {
    const p1 = waitFor(c1, "sync:state", (s) => s.isPlaying === true && Math.abs(s.currentTime - 12.5) < 0.01);
    const p2 = waitFor(c2, "sync:state", (s) => s.isPlaying === true && Math.abs(s.currentTime - 12.5) < 0.01);
    c2.emit("player:play", { time: 12.5 }); // non-host, but mode is "everyone"
    const [r1, r2] = await Promise.all([p1, p2]);
    check("Non-host play reaches both members as sync:state", Boolean(r1 && r2));
    check(
      "sync:state carries serverTime + updatedAt so clients can advance the clock",
      r2 && Number(r2.serverTime) >= Number(r2.updatedAt) && Number.isFinite(r2.playbackRate)
    );
    await sleep(120);
    const p3 = waitFor(c1, "sync:state", () => true);
    c1.emit("sync:request");
    const fresh = await p3;
    check("sync:request re-broadcasts fresh sync:state", Boolean(fresh) && fresh.isPlaying === true);
  }
  {
    const p1 = waitFor(c1, "sync:state", (s) => Math.abs(s.currentTime - 42.25) < 0.01);
    const p2 = waitFor(c2, "sync:state", (s) => Math.abs(s.currentTime - 42.25) < 0.01);
    c1.emit("player:seek", { time: 42.25 });
    const [r1, r2] = await Promise.all([p1, p2]);
    check("Seek is synced to both members", Boolean(r1 && r2));
  }
  {
    const p2 = waitFor(c2, "sync:state", (s) => Math.abs(s.playbackRate - 1.5) < 0.001);
    c2.emit("player:rate", { rate: 1.5 });
    check("Playback rate change is synced", Boolean(await p2));
  }
  {
    const p1 = waitFor(c1, "sync:state", (s) => s.isPlaying === false && Math.abs(s.currentTime - 50) < 0.01 && s.playbackRate === 1.5);
    const p2 = waitFor(c2, "sync:state", (s) => s.isPlaying === false && Math.abs(s.currentTime - 50) < 0.01 && s.playbackRate === 1.5);
    c1.emit("player:pause", { time: 50 });
    const [r1, r2] = await Promise.all([p1, p2]);
    check("Pause is synced to both members (rate preserved)", Boolean(r1 && r2));
    await emitAck(c1, "player:rate", { rate: 1 });
  }

  // ---------- 6. Chat & reactions ----------
  console.log("\n6) Chat, message reactions & floating emoji");
  let msgId = null;
  {
    const p2 = waitFor(c2, "chat:new", (m) => m.type === "chat" && m.text === "Hello everyone! 👋");
    const ack = await emitAck(c1, "chat:send", { text: "Hello everyone! 👋" });
    const got = await p2;
    msgId = got?.id || ack?.id || null;
    check("Chat message reaches the other member", ack?.ok === true && Boolean(got) && got.userId === "user-1" && got.name === "Alex");
  }
  {
    const empty = await emitAck(c1, "chat:send", { text: "   " });
    check("Empty chat message is rejected", empty?.ok === false);
  }
  if (msgId) {
    const p1 = waitFor(c1, "chat:reaction", (r) => r.messageId === msgId && r.reactions?.["🔥"]?.length === 1);
    const ack = await emitAck(c2, "chat:react", { messageId: msgId, emoji: "🔥" });
    const got = await p1;
    check("Emoji reaction is added to the message", ack?.ok === true && Boolean(got) && got.reactions["🔥"][0].name === "Karim");

    const badEmoji = await emitAck(c2, "chat:react", { messageId: msgId, emoji: "🦄" });
    check("Unsupported reaction emoji is rejected", badEmoji?.ok === false);

    const p2 = waitFor(c2, "chat:reaction", (r) => r.messageId === msgId && !r.reactions?.["🔥"]);
    await emitAck(c2, "chat:react", { messageId: msgId, emoji: "🔥" });
    check("Clicking the same emoji again removes the reaction (toggle)", Boolean(await p2));
  }
  {
    const p1 = waitFor(c1, "reaction:new", (r) => r.emoji === "😂");
    const p2 = waitFor(c2, "reaction:new", (r) => r.emoji === "😂");
    c2.emit("reaction:send", { emoji: "😂" });
    const [g1, g2] = await Promise.all([p1, p2]);
    check(
      "Floating emoji reaches everyone (including sender) with name & position",
      Boolean(g1 && g2) && g2.name === "Karim" && Number.isFinite(g2.left) && Boolean(g2.id)
    );
  }

  // ---------- 7. Changing the source ----------
  console.log("\n7) Video sources (movie:change): validation, YouTube, direct MP4, HLS, Drive");
  {
    const ack = await emitAck(c1, "movie:change", { url: "just some words" });
    check("Garbage input is rejected", ack?.ok === false && Boolean(ack?.error));
  }
  {
    const ack = await emitAck(c1, "movie:change", { url: "https://example.com/" });
    check("A normal web page link is rejected (not a video)", ack?.ok === false && Boolean(ack?.error), ack?.error || "");
  }
  {
    const p1 = waitFor(c1, "movie:changed", (d) => d.movie?.kind === "youtube" && d.movie?.id === YT_ID);
    const p2 = waitFor(c2, "movie:changed", (d) => d.movie?.kind === "youtube" && d.movie?.id === YT_ID);
    const pChat = waitFor(c2, "chat:new", (m) => m.type === "system" && /changed the video/.test(m.text || ""));
    const ack = await emitAck(c1, "movie:change", { url: `https://youtu.be/${YT_ID}?t=10` });
    const [r1, r2] = await Promise.all([p1, p2]);
    check(
      "YouTube short link resolves to kind 'youtube' and broadcasts movie:changed",
      ack?.ok === true && ack?.movie?.id === YT_ID && Boolean(r1 && r2) && Array.isArray(r2.subtitles) && r2.subtitles.length === 0
    );
    check(
      "YouTube movie has title/thumbnail and resets playback",
      Boolean(ack?.movie?.name) && /youtube\.com|ytimg\.com/.test(`${ack?.movie?.thumbnail || ""} ${ack?.movie?.view_url || ""}`) && r2?.playback?.isPlaying === false && r2?.playback?.currentTime === 0
    );
    check("Room receives an English system message when the video changes", Boolean(await pChat));

    const folderAck = await emitAck(c1, "movie:change", { url: "https://drive.google.com/drive/folders/" + SAMPLE_DRIVE_FOLDER });
    check("Drive folder links are rejected with a clear error", folderAck?.ok === false && /folder/i.test(folderAck?.error || ""));
  }
  {
    // Direct MP4
    const directProbe = await fetch(DIRECT_MP4, { method: "HEAD" })
      .then((r) => r.ok && /video\//i.test(r.headers.get("content-type") || ""))
      .catch(() => false);
    if (directProbe) {
      const p2 = waitFor(c2, "movie:changed", (d) => d.movie?.kind === "url" && d.movie?.url === DIRECT_MP4);
      const ack = await emitAck(c1, "movie:change", { url: DIRECT_MP4 });
      const got = await p2;
      check(
        "Direct MP4 link resolves as kind 'url' with size/name and broadcasts",
        ack?.ok === true && ack?.movie?.kind === "url" && ack?.movie?.is_stream === false && ack?.movie?.name === "flower.mp4" && Number(ack?.movie?.size) > 0 && Boolean(got)
      );
    } else {
      skip("Direct MP4 link test", "public sample MP4 unreachable from this machine");
    }
  }
  {
    // HLS stream
    const hlsProbe = await fetch(HLS_STREAM, { method: "HEAD" })
      .then((r) => r.ok)
      .catch(() => false);
    if (hlsProbe) {
      const ack = await emitAck(c1, "movie:change", { url: HLS_STREAM });
      check(
        "HLS .m3u8 link resolves with is_stream=true",
        ack?.ok === true && ack?.movie?.kind === "url" && ack?.movie?.is_stream === true && ack?.movie?.extension === "m3u8",
        JSON.stringify(ack?.error || ack?.movie || {})
      );
    } else {
      skip("HLS stream test", "public sample HLS stream unreachable from this machine");
    }
  }
  if (driveReachable) {
    const p2 = waitFor(c2, "movie:changed", (d) => d.movie?.kind === "drive" && d.movie?.id === SAMPLE_DRIVE_FILE);
    const ack = await emitAck(c1, "movie:change", { url: SAMPLE_DRIVE_FILE });
    const got = await p2;
    check("Google Drive file ID resolves as kind 'drive' and broadcasts", ack?.ok === true && Boolean(got));
  } else {
    skip("Drive movie:change test", "Google Drive unreachable");
  }

  // ---------- 8. Local video uploads ----------
  console.log("\n8) Local video uploads (auth, progress endpoint, range streaming, replacement cleanup)");
  const fixtureA = makeFixture(150000, 1);
  {
    const noAuth = await uploadVideo(BASE, code, null, "noauth.mp4", fixtureA);
    check("Upload without a member token is rejected (403)", noAuth.status === 403 && noAuth.json?.ok === false);
    const badAuth = await uploadVideo(BASE, code, "deadbeef", "badauth.mp4", fixtureA);
    check("Upload with an invalid token is rejected (403)", badAuth.status === 403 && badAuth.json?.ok === false && /not authorized/i.test(badAuth.json?.error?.message || ""));
    const badExt = await uploadVideo(BASE, code, token2, "malware.exe", fixtureA);
    check("Unsupported extension is rejected (400)", badExt.status === 400 && /unsupported/i.test(badExt.json?.error?.message || ""));
    const empty = await uploadVideo(BASE, code, token2, "empty.mp4", Buffer.alloc(0));
    check("Empty upload is rejected (400)", empty.status === 400 && /empty/i.test(empty.json?.error?.message || ""));
  }

  let uploadedA = null;
  {
    const p1 = waitFor(c1, "movie:changed", (d) => d.movie?.kind === "upload" && d.movie?.size === fixtureA.length);
    const p2 = waitFor(c2, "movie:changed", (d) => d.movie?.kind === "upload" && d.movie?.size === fixtureA.length);
    const res = await uploadVideo(BASE, code, token2, "My Holiday Clip.mp4", fixtureA);
    const [r1, r2] = await Promise.all([p1, p2]);
    uploadedA = res.json?.data?.movie;
    check(
      "Member uploads a video (everyone mode) and both clients get movie:changed",
      res.status === 200 && res.json?.ok === true && uploadedA?.kind === "upload" && uploadedA?.name === "My Holiday Clip.mp4" && uploadedA?.uploaded_by === "Karim" && Boolean(r1 && r2) && r2?.movie?.id === uploadedA?.id && Array.isArray(r2?.subtitles) && r2.subtitles.length === 0,
      `status=${res.status} body=${res.text.slice(0, 200)}`
    );
    check(
      "Upload response contains a playable /api/uploads URL and metadata",
      /^\/api\/uploads\/[A-Z0-9]+\/up_[a-f0-9]{12}\/video\.mp4$/.test(uploadedA?.url || "") &&
        uploadedA?.size_human &&
        uploadedA?.extension === "mp4" &&
        /^video\/mp4/.test(uploadedA?.mime_type || ""),
      uploadedA?.url
    );
  }

  if (uploadedA) {
    const fileUrl = `${BASE}${uploadedA.url}`;
    const full = await fetch(fileUrl);
    const fullBuf = Buffer.from(await full.arrayBuffer());
    check("Uploaded file can be downloaded in full with the correct bytes", full.status === 200 && fullBuf.length === fixtureA.length && fullBuf.equals(fixtureA));
    check(
      "Uploaded file is served with video/mp4, accept-ranges and cache-control",
      /^video\/mp4/.test(full.headers.get("content-type") || "") && full.headers.get("accept-ranges") === "bytes" && full.headers.get("cache-control") === "no-store"
    );

    const part = await fetch(fileUrl, { headers: { Range: "bytes=0-99" } });
    const partBuf = Buffer.from(await part.arrayBuffer());
    check(
      "Range bytes=0-99 returns 206 with Content-Range and exact 100 bytes",
      part.status === 206 &&
        part.headers.get("content-range") === `bytes 0-99/${fixtureA.length}` &&
        part.headers.get("content-length") === "100" &&
        partBuf.length === 100 &&
        partBuf.equals(fixtureA.subarray(0, 100)),
      `status=${part.status} range=${part.headers.get("content-range")} len=${partBuf.length}`
    );

    const mid = await fetch(fileUrl, { headers: { Range: "bytes=1000-1999" } });
    const midBuf = Buffer.from(await mid.arrayBuffer());
    check(
      "Range bytes=1000-1999 returns the matching slice",
      mid.status === 206 && midBuf.equals(fixtureA.subarray(1000, 2000)),
      `status=${mid.status} len=${midBuf.length}`
    );

    const suffix = await fetch(fileUrl, { headers: { Range: "bytes=-64" } });
    const suffixBuf = Buffer.from(await suffix.arrayBuffer());
    check(
      "Suffix range bytes=-64 returns the last 64 bytes",
      suffix.status === 206 && suffix.headers.get("content-range") === `bytes ${fixtureA.length - 64}-${fixtureA.length - 1}/${fixtureA.length}` && suffixBuf.equals(fixtureA.subarray(fixtureA.length - 64)),
      `status=${suffix.status} len=${suffixBuf.length}`
    );

    const badRange = await fetch(fileUrl, { headers: { Range: "bytes=99999999-" } });
    check("Out-of-bounds range returns 416 with Content-Range: bytes */size", badRange.status === 416 && badRange.headers.get("content-range") === `bytes */${fixtureA.length}`);

    const head = await fetch(fileUrl, { method: "HEAD" });
    check("HEAD returns 200 with Content-Length", head.status === 200 && head.headers.get("content-length") === String(fixtureA.length));

    const denied = await getJson(`${BASE}/api/uploads/${code}/up_000000000000/video.mp4`);
    check("Non-existent upload returns 404", denied.status === 404 && denied.json?.ok === false);
    const traversal = await getJson(`${BASE}/api/uploads/${code}/..%2F..%2Fdata/video.mp4`);
    check("Path traversal attempts are rejected", traversal.status === 400 || traversal.status === 404);
  }

  // Replace the upload with a second upload → old files must be removed
  const fixtureB = makeFixture(120000, 2);
  let uploadedB = null;
  let oldAUrl = uploadedA?.url || null;
  {
    const p2 = waitFor(c2, "movie:changed", (d) => d.movie?.kind === "upload" && d.movie?.size === fixtureB.length);
    const res = await uploadVideo(BASE, code, token1, "second-clip.mp4", fixtureB);
    uploadedB = res.json?.data?.movie;
    const got = await p2;
    check("Second upload replaces the movie for everyone", res.status === 200 && res.json?.ok === true && Boolean(got) && got.movie?.id === uploadedB?.id && uploadedB?.uploaded_by === "Alex");
  }
  if (oldAUrl && uploadedB) {
    const oldRes = await getJson(`${BASE}${oldAUrl}`);
    check("Replacing an uploaded video deletes the previous upload", oldRes.status === 404);
    const newRes = await fetch(`${BASE}${uploadedB.url}`);
    const newBuf = Buffer.from(await newRes.arrayBuffer());
    check("New upload is served correctly", newRes.status === 200 && newBuf.equals(fixtureB));
    uploadedA = uploadedB; // current upload is now B
  }

  // ---------- 9. Subtitles ----------
  console.log("\n9) Subtitle uploads (.srt → .vtt, .vtt), broadcast & removal");
  let subIdToKeep = null;
  let subUrlToKeep = null;
  {
    const noAuth = await uploadSubtitle(BASE, code, null, "noauth.srt", SRT_SAMPLE);
    check("Subtitle upload without a token is rejected (403)", noAuth.status === 403 && noAuth.json?.ok === false);

    const p1 = waitFor(c1, "subtitles:updated", (d) => d.subtitles?.length === 1);
    const p2 = waitFor(c2, "subtitles:updated", (d) => d.subtitles?.length === 1);
    const pMsg = waitFor(c1, "chat:new", (m) => m.type === "system" && /added subtitles/.test(m.text || ""));
    const res = await uploadSubtitle(BASE, code, token2, "English.srt", SRT_SAMPLE);
    const sub = res.json?.data?.subtitle;
    const [u1, u2] = await Promise.all([p1, p2]);
    subIdToKeep = sub?.id || null;
    subUrlToKeep = sub?.url || null;
    check(
      "SRT upload succeeds and broadcasts subtitles:updated",
      res.status === 200 && res.json?.ok === true && Boolean(u1 && u2) && sub?.name === "English.srt" && sub?.uploaded_by === "Karim" && /^sub_[a-f0-9]{12}$/.test(sub?.id || ""),
      `status=${res.status} body=${res.text.slice(0, 200)}`
    );
    check(
      "Subtitle URL is a converted .vtt under /api/uploads/:room/subs/",
      new RegExp(`^/api/uploads/${code}/subs/sub_[a-f0-9]{12}\\.vtt$`).test(sub?.url || ""),
      sub?.url
    );
    check("Subtitle upload posts an English system chat message", Boolean(await pMsg));

    if (subUrlToKeep) {
      const vttRes = await fetch(`${BASE}${subUrlToKeep}`);
      const vtt = await vttRes.text();
      check(
        "SRT is converted to valid WebVTT (header, dotted timestamps, cue text, no numeric cue index)",
        vttRes.status === 200 &&
          /^text\/vtt/.test(vttRes.headers.get("content-type") || "") &&
          vtt.startsWith("WEBVTT") &&
          vtt.includes("00:00:01.000 --> 00:00:03.500") &&
          vtt.includes("00:00:04.000 --> 00:00:06.250") &&
          vtt.includes("Hello from the test suite!") &&
          vtt.includes("Second line\ncontinues here.") &&
          !/\n1\n00:00:01/.test(vtt),
        JSON.stringify(vtt.slice(0, 160))
      );
    }

    // Invalid files
    const notSub = await uploadSubtitle(BASE, code, token2, "notes.srt", "this is not a subtitle file");
    check("Invalid subtitle content is rejected (no cues)", notSub.status === 400 && /subtitle/i.test(notSub.json?.error?.message || ""));
    const wrongExt = await uploadSubtitle(BASE, code, token2, "notes.txt", SRT_SAMPLE);
    check("Non .srt/.vtt subtitle file is rejected", wrongExt.status === 400 && /\.srt|\.vtt/i.test(wrongExt.json?.error?.message || ""));
  }
  if (subIdToKeep) {
    const p1 = waitFor(c1, "subtitles:updated", (d) => Array.isArray(d.subtitles) && d.subtitles.length === 0);
    const ack = await emitAck(c2, "subtitle:remove", { id: subIdToKeep });
    const got = await p1;
    check("A member can remove a subtitle track (everyone mode) and it broadcasts", ack?.ok === true && Boolean(got));
    const gone = await getJson(`${BASE}${subUrlToKeep}`);
    check("Removed subtitle file is deleted from disk", gone.status === 404);
    const again = await emitAck(c2, "subtitle:remove", { id: subIdToKeep });
    check("Removing a missing subtitle returns an error", again?.ok === false);
  }
  {
    // Upload an existing .vtt directly
    const p2 = waitFor(c2, "subtitles:updated", (d) => d.subtitles?.some((s) => s.name === "ready.vtt"));
    const res = await uploadSubtitle(BASE, code, token1, "ready.vtt", VTT_SAMPLE);
    const got = await p2;
    check("A .vtt file uploads as-is", res.status === 200 && res.json?.ok === true && Boolean(got));
    if (res.json?.data?.subtitle?.url) {
      const vtt = await (await fetch(`${BASE}${res.json.data.subtitle.url}`)).text();
      check("WebVTT content is kept unchanged", vtt.startsWith("WEBVTT") && vtt.includes("00:00:00.500 --> 00:00:02.000"));
    }
  }
  // Add one more subtitle for permission tests
  {
    const res = await uploadSubtitle(BASE, code, token2, "spanish.srt", SRT_SAMPLE);
    check("A second subtitle track can be added", res.status === 200 && res.json?.ok === true && res.json?.data?.subtitles?.length === 2);
  }

  // ---------- 10. Host-only mode ----------
  console.log("\n10) Control mode: host-only (permissions for playback, video, uploads & subtitles)");
  {
    const ackBad = await emitAck(c2, "control:mode", { mode: "host-only" });
    check("Non-host cannot change the control mode", ackBad?.ok === false && /host/i.test(ackBad?.error || ""));

    const pUsers = waitFor(c2, "users:updated", (u) => u.controlMode === "host-only");
    const pSys = waitFor(c2, "chat:new", (m) => m.type === "system" && /only the host can play/.test(m.text || ""));
    const ackMode = await emitAck(c1, "control:mode", { mode: "host-only" });
    check("Host enables host-only mode and everyone is notified", ackMode?.ok === true && Boolean(await pUsers) && Boolean(await pSys));
  }
  {
    const errP = waitFor(c2, "room:error", (e) => /only the host/i.test(e.message || ""));
    let leaked = false;
    const leakP = waitFor(c2, "sync:state", () => true, 450).then((x) => {
      if (x) leaked = true;
    });
    c2.emit("player:play", { time: 3 });
    check("Non-host play is blocked in host-only mode (room:error)", Boolean(await errP));
    await leakP;
    check("No sync:state leaks when control is denied", leaked === false);

    const seekErr = waitFor(c2, "room:error", (e) => /only the host/i.test(e.message || ""));
    c2.emit("player:seek", { time: 9 });
    check("Non-host seek is blocked in host-only mode", Boolean(await seekErr));
  }
  {
    const pHost = waitFor(c2, "sync:state", (s) => s.isPlaying === true && Math.abs(s.currentTime - 77) < 0.01);
    c1.emit("player:play", { time: 77 });
    check("Host play still works in host-only mode", Boolean(await pHost));
  }
  {
    const ack = await emitAck(c2, "movie:change", { url: YT_URL });
    check("Non-host cannot change the video in host-only mode", ack?.ok === false && /host/i.test(ack?.error || ""));
  }
  const fixtureC = makeFixture(90000, 3);
  {
    const deny = await uploadVideo(BASE, code, token2, "blocked.mp4", fixtureC);
    check("Non-host video upload is rejected in host-only mode (403)", deny.status === 403 && /host/i.test(deny.json?.error?.message || ""));
    const denySub = await uploadSubtitle(BASE, code, token2, "blocked.srt", SRT_SAMPLE);
    check("Non-host subtitle upload is rejected in host-only mode (403)", denySub.status === 403 && /host/i.test(denySub.json?.error?.message || ""));
  }
  // Host removes a subtitle and uploads a new video in host-only mode
  {
    const res = await uploadSubtitle(BASE, code, token1, "host-added.srt", SRT_SAMPLE);
    const sub = res.json?.data?.subtitle;
    check("Host can upload subtitles in host-only mode", res.status === 200 && res.json?.ok === true && Array.isArray(res.json?.data?.subtitles) && res.json.data.subtitles.length === 3);
    if (sub?.id) {
      const deny = await emitAck(c2, "subtitle:remove", { id: sub.id });
      check("Non-host cannot remove subtitles in host-only mode", deny?.ok === false && /host/i.test(deny?.error || ""));
      const p2 = waitFor(c2, "subtitles:updated", (d) => d.subtitles?.length === 2 && !d.subtitles.some((s) => s.id === sub.id));
      const ok = await emitAck(c1, "subtitle:remove", { id: sub.id });
      check("Host can remove subtitles in host-only mode", ok?.ok === true && Boolean(await p2));
    }

    const pMovie = waitFor(c2, "movie:changed", (d) => d.movie?.kind === "upload" && d.movie?.size === fixtureC.length);
    const up = await uploadVideo(BASE, code, token1, "host-clip.mp4", fixtureC);
    const got = await pMovie;
    check(
      "Host can upload a video in host-only mode; it replaces the movie and clears subtitles",
      up.status === 200 && up.json?.ok === true && Boolean(got) && Array.isArray(got.subtitles) && got.subtitles.length === 0 && got.movie?.uploaded_by === "Alex",
      `status=${up.status} body=${up.text.slice(0, 160)}`
    );
    if (uploadedB?.url) {
      const old = await getJson(`${BASE}${uploadedB.url}`);
      check("Previous upload is deleted when replaced by a new upload", old.status === 404);
    }

    // Back to everyone mode
    const pUsers = waitFor(c2, "users:updated", (u) => u.controlMode === "everyone");
    const back = await emitAck(c1, "control:mode", { mode: "everyone" });
    check("Host switches back to 'everyone' mode", back?.ok === true && Boolean(await pUsers));

    const pPlay = waitFor(c1, "sync:state", (s) => s.isPlaying === true && Math.abs(s.currentTime - 5) < 0.01);
    c2.emit("player:play", { time: 5 });
    check("Non-host can control playback again after switching back", Boolean(await pPlay));
  }

  // ---------- 11. Host transfer & buffering ----------
  console.log("\n11) Host transfer & buffering indicator");
  {
    const denyTransfer = await emitAck(c2, "host:transfer", { userId: "user-1" });
    check("Non-host cannot transfer the host role", denyTransfer?.ok === false);

    const pUsers = waitFor(c1, "users:updated", (u) => u.hostId === "user-2");
    const pSys = waitFor(c1, "chat:new", (m) => m.type === "system" && /Karim is now the host/.test(m.text || ""));
    const ack = await emitAck(c1, "host:transfer", { userId: "user-2" });
    const [u, sys] = await Promise.all([pUsers, pSys]);
    check("Host can transfer the host role to another member", ack?.ok === true && Boolean(u) && Boolean(sys) && u.users.find((x) => x.id === "user-2")?.isHost === true && u.users.find((x) => x.id === "user-1")?.isHost === false);

    const oldHostMode = await emitAck(c1, "control:mode", { mode: "host-only" });
    check("Former host loses host powers", oldHostMode?.ok === false);
    const newHostMode = await emitAck(c2, "control:mode", { mode: "host-only" });
    check("New host gains host powers", newHostMode?.ok === true);
    await emitAck(c2, "control:mode", { mode: "everyone" });
  }
  {
    const pOn = waitFor(c1, "users:updated", (u) => u.users.find((x) => x.id === "user-2")?.buffering === true);
    c2.emit("user:buffering", { buffering: true });
    const on = await pOn;
    const pOff = waitFor(c1, "users:updated", (u) => u.users.find((x) => x.id === "user-2")?.buffering === false);
    c2.emit("user:buffering", { buffering: false });
    const off = await pOff;
    check("Buffering state is broadcast to other members (on and off)", Boolean(on && off));
  }

  // ---------- 12. Leave & disconnect ----------
  console.log("\n12) Leaving: host promotion when the host disconnects");
  {
    const pUsers = waitFor(c1, "users:updated", (u) => u.hostId === "user-1" && u.users.length === 1);
    const pNewHost = waitFor(c1, "chat:new", (m) => m.type === "system" && /Alex is now the host/.test(m.text || ""));
    const pLeft = waitFor(c1, "chat:new", (m) => m.type === "system" && /Karim left the room/.test(m.text || ""));
    c2.disconnect();
    const [u, nh, lf] = await Promise.all([pUsers, pNewHost, pLeft]);
    check("When the host disconnects, the remaining member becomes host", Boolean(u) && Boolean(nh));
    check("An English 'left the room' system message is emitted", Boolean(lf));
  }

  const leaveAck = await emitAck(c1, "room:leave", null, 3000);
  check("room:leave acknowledges with ok", leaveAck?.ok === true);
  await sleep(100);
  c1.disconnect();

  // ---------- 13. 24h auto-delete (isolated copy) ----------
  console.log("\n13) Auto-delete of inactive rooms & uploads (isolated temp copy, TTL patched to 1.5s)");
  await testPruneInIsolation();

  console.log(`\n========== Result: ${pass} passed, ${fail} failed ==========\n`);
  return fail;
}

// ============================================================
// 24h auto-delete test — runs a throwaway copy of server/ in a temp dir with a tiny TTL
// ============================================================

async function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

async function waitHealth(base, timeoutMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(`${base}/api/health`);
      if (r.ok) return true;
    } catch {}
    await sleep(150);
  }
  return false;
}

async function testPruneInIsolation() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wp-prune-"));
  let child = null;
  let sock = null;
  try {
    fs.cpSync(path.join(PROJECT_ROOT, "server"), path.join(tmp, "server"), { recursive: true });
    fs.writeFileSync(path.join(tmp, "package.json"), JSON.stringify({ name: "wp-prune-test", private: true, type: "module" }));
    try {
      fs.symlinkSync(path.join(PROJECT_ROOT, "node_modules"), path.join(tmp, "node_modules"), "dir");
    } catch {
      // Windows without developer mode: a directory junction needs no special privilege
      try {
        fs.symlinkSync(path.join(PROJECT_ROOT, "node_modules"), path.join(tmp, "node_modules"), "junction");
      } catch {}
    }
    // Patch the TTL constant in the copied rooms.js only
    const roomsFile = path.join(tmp, "server", "rooms.js");
    const roomsSrc = fs.readFileSync(roomsFile, "utf8");
    const patched = roomsSrc.replace(/export const ROOM_TTL_MS = [^;]+;/, "export const ROOM_TTL_MS = 1500;");
    if (patched === roomsSrc) {
      skip("Auto-delete test", "could not patch ROOM_TTL_MS in the copied rooms.js");
      return;
    }
    fs.writeFileSync(roomsFile, patched, "utf8");
    // Keep the copied server from serving the real dist/ — not needed for API tests

    const port = await getFreePort();
    const localBase = `http://127.0.0.1:${port}`;
    const spawnServer = () =>
      spawn(process.execPath, ["server/index.js"], {
        cwd: tmp,
        env: { ...process.env, PORT: String(port), HOST: "127.0.0.1", ROOM_TTL_HOURS: "24", MAX_UPLOAD_MB: "16" },
        stdio: "ignore",
      });

    child = spawnServer();
    if (!(await waitHealth(localBase))) {
      check("Isolated server starts", false);
      return;
    }
    check("Isolated server starts", true);

    const created = await getJson(`${localBase}/api/rooms`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const rcode = created.json?.data?.code;
    if (!rcode) return check("Isolated room created", false);

    sock = await connectClient(localBase);
    const joined = await emitAck(sock, "room:join", { code: rcode, name: "Tester", userId: "prune-user" });
    const ptoken = joined?.you?.token;
    const up = await uploadVideo(localBase, rcode, ptoken, "temp.mp4", makeFixture(50000, 9));
    const fileUrl = up.json?.data?.movie?.url;
    const uploadOk = up.status === 200 && Boolean(fileUrl);
    check("Isolated room has an uploaded file before pruning", uploadOk);
    sock.disconnect();
    sock = null;

    // Let the room sit inactive past the 1.5s TTL
    await sleep(1900);

    // While the server is still running, no prune timer has fired yet — the room should still exist
    const stillThere = await getJson(`${localBase}/api/rooms/${rcode}`);
    check("Room is not deleted before cleanup runs (TTL passed, server still up)", stillThere.status === 200);

    // Graceful restart → loadRooms() runs pruneOldRooms()
    child.kill("SIGTERM");
    await new Promise((r) => {
      child.once("exit", r);
      setTimeout(r, 1500);
    });
    child = spawnServer();
    if (!(await waitHealth(localBase))) {
      check("Isolated server restarts", false);
      return;
    }
    check("Isolated server restarts", true);

    const gone = await getJson(`${localBase}/api/rooms/${rcode}`);
    check("Inactive room is auto-deleted on cleanup after the TTL", gone.status === 404 && gone.json?.ok === false);
    if (fileUrl) {
      const goneFile = await getJson(`${localBase}${fileUrl}`);
      check("Uploaded files of the deleted room are removed", goneFile.status === 404);
    }
    const uploadsDir = path.join(tmp, "uploads", rcode);
    check("Upload directory for the expired room is deleted", !fs.existsSync(uploadsDir));
    const dataFile = path.join(tmp, "data", "rooms.json");
    let persisted = {};
    try {
      persisted = JSON.parse(fs.readFileSync(dataFile, "utf8"));
    } catch {}
    check("Expired room is removed from rooms.json", !persisted[rcode]);
  } catch (e) {
    check("Auto-delete test ran without exceptions", false, e.message);
  } finally {
    try {
      sock?.disconnect();
    } catch {}
    try {
      child?.kill("SIGKILL");
    } catch {}
    try {
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch {}
  }
}

// ============================================================

async function ensureServer() {
  try {
    const r = await fetch(`${BASE}/api/health`);
    return { child: null, ok: r.ok };
  } catch {
    console.log("Server is not running — starting it automatically…");
    const child = spawn(process.execPath, ["server/index.js"], {
      cwd: PROJECT_ROOT,
      env: { ...process.env, PORT: new URL(BASE).port || "3001" },
      stdio: "ignore",
    });
    for (let i = 0; i < 40; i++) {
      await sleep(250);
      try {
        const r = await fetch(`${BASE}/api/health`);
        if (r.ok) return { child, ok: true };
      } catch {}
    }
    child.kill();
    return { child: null, ok: false };
  }
}

const { child, ok } = await ensureServer();
if (!ok) {
  console.error(`❌ Could not reach a server at ${BASE}. Start it first with \`npm start\`.`);
  process.exit(1);
}
let exitCode = 0;
try {
  const failed = await main();
  exitCode = failed > 0 ? 1 : 0;
} catch (e) {
  console.error("Test run crashed:", e);
  exitCode = 1;
}
if (child) {
  await sleep(200);
  child.kill();
}
await sleep(100);
process.exit(exitCode);
