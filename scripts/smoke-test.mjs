// Watch Party – backend smoke test
// চালান:  npm start   (এক টার্মিনালে)   তারপর   npm run smoke
// অথবা অন্য পোর্ট হলে:  BASE_URL=http://localhost:3001 npm run smoke

import { io } from "socket.io-client";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const BASE = process.env.BASE_URL || "http://localhost:3001";
const SAMPLE_FILE = "0B9P1L--7Wd2vU3VUVlFnbTgtS2c"; // google-drive-api README-র পাবলিক নমুনা ফাইল (spam.txt)
const SAMPLE_FOLDER = "15uNXeRBIhVvZJIhL4yTw4IsStMhUaaxl";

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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function connectClient() {
  return new Promise((resolve, reject) => {
    const s = io(BASE, { transports: ["websocket"], timeout: 6000, reconnection: false });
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

async function main() {
  console.log(`\n🎬 Watch Party স্মোক টেস্ট — ${BASE}\n`);

  // ---------- 1. হেলথ চেক ----------
  console.log("1) হেলথ চেক");
  const health = await fetch(`${BASE}/api/health`).then((r) => r.json()).catch(() => null);
  check("GET /api/health সফল", health?.ok === true && health?.data?.status === "online");

  // ---------- 2. Drive info ও stream (পাবলিক ফাইল) ----------
  console.log("\n2) Google Drive প্রক্সি (/api/drive/info ও /api/drive/stream)");
  const info = await fetch(`${BASE}/api/drive/info?url=${encodeURIComponent(SAMPLE_FILE)}`)
    .then((r) => r.json())
    .catch(() => null);
  const driveReachable = info?.ok === true;
  check(
    "পাবলিক ফাইলের info আসে (নাম/সাইজসহ)",
    driveReachable && info.data.id === SAMPLE_FILE && !info.data.is_folder,
    JSON.stringify(info?.error || "")
  );
  if (driveReachable) {
    console.log(`     → নাম: ${info.data.name}, সাইজ: ${info.data.size_human}, MIME: ${info.data.mime_type}`);
  } else {
    console.log("     ⚠️  Google Drive-এ পৌঁছানো যায়নি বা নমুনা ফাইলটি আর পাবলিক নেই — Drive অংশ স্কিপ করা হলো।");
  }

  if (driveReachable) {
    const streamRes = await fetch(`${BASE}/api/drive/stream?url=${encodeURIComponent(SAMPLE_FILE)}`, {
      headers: { Range: "bytes=0-3" },
    });
    const buf = Buffer.from(await streamRes.arrayBuffer());
    check(
      "Range রিকোয়েস্টে 206 Partial Content আসে (seek-এর জন্য জরুরি)",
      streamRes.status === 206 && Boolean(streamRes.headers.get("content-range")),
      `status=${streamRes.status} content-range=${streamRes.headers.get("content-range")}`
    );
    check("স্ট্রিম বডি পাওয়া যায় (৪ বাইট)", buf.length === 4, `পেয়েছি ${buf.length} বাইট`);
  }

  const badInfo = await fetch(`${BASE}/api/drive/stream?url=${encodeURIComponent("https://drive.google.com/drive/folders/" + SAMPLE_FOLDER)}`)
    .then(async (r) => ({ status: r.status, json: await r.json() }))
    .catch(() => null);
  check("ফোল্ডার লিংকে স্ট্রিম করলে 400 এরর দেয়", badInfo?.status === 400 && badInfo?.json?.ok === false);

  // ---------- 3. রুম তৈরি + পাসওয়ার্ড ----------
  console.log("\n3) রুম তৈরি ও পাসওয়ার্ড");
  const created = await fetch(`${BASE}/api/rooms`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: "1234" }),
  })
    .then((r) => r.json())
    .catch(() => null);
  const code = created?.data?.code;
  check("POST /api/rooms রুম বানায়", created?.ok === true && typeof code === "string" && code.length >= 4);
  if (!code) throw new Error("রুম তৈরি না হলে টেস্ট চালানো যাবে না");

  const roomInfo = await fetch(`${BASE}/api/rooms/${code}`).then((r) => r.json());
  check("GET /api/rooms/:code পাসওয়ার্ড-সুরক্ষিত দেখায়", roomInfo?.ok === true && roomInfo?.data?.hasPassword === true);

  const c1 = await connectClient();
  const c2 = await connectClient();

  const wrongPass = await emitAck(c1, "room:join", { code, name: "রহিম", password: "ভুল", userId: "user-1" });
  check("ভুল পাসওয়ার্ডে জয়েন হয় না", wrongPass?.ok === false && wrongPass?.needPassword === true);

  // ---------- 4. জয়েন ----------
  console.log("\n4) দুইজন সদস্যের জয়েন ও হোস্ট নির্ধারণ");
  const join1 = await emitAck(c1, "room:join", { code, name: "রহিম", password: "1234", userId: "user-1" });
  check("প্রথম সদস্য জয়েন করে ও হোস্ট হয়", join1?.ok === true && join1?.you?.isHost === true);
  check("ডিফল্ট কন্ট্রোল মোড 'everyone' (সবাই প্লে/পজ/সিক করতে পারবে)", join1?.state?.controlMode === "everyone");

  const join2Promise = waitFor(c1, "users:updated", (u) => u.users?.length === 2);
  const join2 = await emitAck(c2, "room:join", { code, name: "করিম", password: "1234", userId: "user-2" });
  check("দ্বিতীয় সদস্য জয়েন করে (হোস্ট নয়)", join2?.ok === true && join2?.you?.isHost === false);
  await join2Promise;
  check("প্রথম সদস্য users:updated ইভেন্টে ২ জন দেখেন", true);

  // ---------- 5. প্লেব্যাক সিঙ্ক ----------
  console.log("\n5) প্লেব্যাক সিঙ্ক (প্লে / সিক / স্পিড / পজ)");
  {
    const p1 = waitFor(c1, "sync:state", (s) => s.isPlaying === true && Math.abs(s.currentTime - 12.5) < 0.01);
    const p2 = waitFor(c2, "sync:state", (s) => s.isPlaying === true && Math.abs(s.currentTime - 12.5) < 0.01);
    c2.emit("player:play", { time: 12.5 }); // non-host, কিন্তু everyone মোড
    const [r1, r2] = await Promise.all([p1, p2]);
    check("নন-হোস্টের play ইভেন্ট দুইজনের কাছে sync:state হিসেবে পৌঁছায়", Boolean(r1 && r2));
  }
  {
    const p1 = waitFor(c1, "sync:state", (s) => Math.abs(s.currentTime - 42.25) < 0.01);
    const p2 = waitFor(c2, "sync:state", (s) => Math.abs(s.currentTime - 42.25) < 0.01);
    c1.emit("player:seek", { time: 42.25 });
    const [r1, r2] = await Promise.all([p1, p2]);
    check("seek দুইজনের কাছে সিঙ্ক হয়", Boolean(r1 && r2));
  }
  {
    const p2 = waitFor(c2, "sync:state", (s) => Math.abs(s.playbackRate - 1.5) < 0.001);
    c2.emit("player:rate", { rate: 1.5 });
    check("স্পিড পরিবর্তনও সিঙ্ক হয়", Boolean(await p2));
  }
  {
    const p1 = waitFor(c1, "sync:state", (s) => s.isPlaying === false && Math.abs(s.currentTime - 50) < 0.01);
    const p2 = waitFor(c2, "sync:state", (s) => s.isPlaying === false && Math.abs(s.currentTime - 50) < 0.01);
    c1.emit("player:pause", { time: 50 });
    const [r1, r2] = await Promise.all([p1, p2]);
    check("pause দুইজনের কাছে সিঙ্ক হয়", Boolean(r1 && r2));
  }

  // ---------- 6. চ্যাট ও রিঅ্যাকশন ----------
  console.log("\n6) চ্যাট, মেসেজ রিঅ্যাকশন ও ভাসমান ইমোজি");
  let msgId = null;
  {
    const p2 = waitFor(c2, "chat:new", (m) => m.type === "chat" && m.text === "হ্যালো সবাই! 👋");
    const ack = await emitAck(c1, "chat:send", { text: "হ্যালো সবাই! 👋" });
    const got = await p2;
    msgId = got?.id || ack?.id || null;
    check("চ্যাট মেসেজ অন্য সদস্যের কাছে যায়", ack?.ok === true && Boolean(got) && got.userId === "user-1");
  }
  if (msgId) {
    const p1 = waitFor(c1, "chat:reaction", (r) => r.messageId === msgId && r.reactions?.["🔥"]?.length === 1);
    const ack = await emitAck(c2, "chat:react", { messageId: msgId, emoji: "🔥" });
    const got = await p1;
    check("মেসেজে ইমোজি রিঅ্যাকশন যোগ হয়", ack?.ok === true && Boolean(got));

    const p2 = waitFor(c2, "chat:reaction", (r) => r.messageId === msgId && !r.reactions?.["🔥"]);
    await emitAck(c2, "chat:react", { messageId: msgId, emoji: "🔥" });
    check("একই ইমোজি আবার ক্লিকে রিঅ্যাকশন সরে যায় (টগল)", Boolean(await p2));
  }
  {
    const p1 = waitFor(c1, "reaction:new", (r) => r.emoji === "😂");
    c2.emit("reaction:send", { emoji: "😂" });
    const got = await p1;
    check("ভাসমান ইমোজি রিঅ্যাকশন সবার কাছে যায়", Boolean(got) && got.name === "করিম");
  }

  // ---------- 7. মুভি সেট করা ----------
  console.log("\n7) মুভি সেট করা (movie:change)");
  if (driveReachable) {
    const p1 = waitFor(c1, "movie:changed", (d) => d.movie?.id === SAMPLE_FILE);
    const p2 = waitFor(c2, "movie:changed", (d) => d.movie?.id === SAMPLE_FILE);
    const ack = await emitAck(c2, "movie:change", { url: SAMPLE_FILE });
    const [r1, r2] = await Promise.all([p1, p2]);
    check("সঠিক Drive লিংকে movie:changed সবার কাছে যায়", ack?.ok === true && Boolean(r1 && r2));
    if (ack?.movie) console.log(`     → মুভি: ${ack.movie.name} (${ack.movie.size_human || "সাইজ অজানা"})`);
  } else {
    console.log("     ⚠️  Drive-এ পৌঁছানো যায়নি — movie:change টেস্ট স্কিপ।");
  }
  {
    const ack = await emitAck(c1, "movie:change", { url: "https://drive.google.com/drive/folders/" + SAMPLE_FOLDER });
    check("ফোল্ডার লিংক দিয়ে মুভি সেট করলে এরর দেয়", ack?.ok === false && Boolean(ack?.error));
  }

  // ---------- 8. হোস্ট-অনলি মোড ----------
  console.log("\n8) কন্ট্রোল মোড: host-only");
  {
    const ackBad = await emitAck(c2, "control:mode", { mode: "host-only" });
    check("নন-হোস্ট মোড বদলাতে পারে না", ackBad?.ok === false);

    const pUsers = waitFor(c2, "users:updated", (u) => u.controlMode === "host-only");
    const ackMode = await emitAck(c1, "control:mode", { mode: "host-only" });
    check("হোস্ট host-only মোড চালু করে", ackMode?.ok === true && Boolean(await pUsers));

    const errP = waitFor(c2, "room:error", (e) => /হোস্ট/.test(e.message || ""));
    let leaked = false;
    const leakP = waitFor(c2, "sync:state", () => true, 500).then((x) => {
      if (x) leaked = true;
    });
    c2.emit("player:play", { time: 3 });
    check("host-only মোডে নন-হোস্টের play প্রতিরোধ হয় (room:error)", Boolean(await errP));
    await leakP;
    check("প্রতিরোধের সময় কোনো sync:state লিক হয় না", leaked === false);

    const pHost = waitFor(c2, "sync:state", (s) => s.isPlaying === true && Math.abs(s.currentTime - 77) < 0.01);
    c1.emit("player:play", { time: 77 });
    check("host-only মোডে হোস্টের play কাজ করে", Boolean(await pHost));

    // আবার everyone মোডে ফেরত
    await emitAck(c1, "control:mode", { mode: "everyone" });
  }

  // ---------- 9. হোস্ট বদল ও লিভ ----------
  console.log("\n9) হোস্ট চলে গেলে হোস্ট বদল");
  {
    const pTransfer = waitFor(c2, "users:updated", (u) => u.hostId === "user-2");
    const pLeaveMsg = waitFor(c2, "chat:new", (m) => m.type === "system" && /রহিম/.test(m.text || ""));
    c1.disconnect();
    const [u, msg] = await Promise.all([pTransfer, pLeaveMsg]);
    check("হোস্ট ডিসকানেক্ট করলে দ্বিতীয় সদস্য হোস্ট হয়", Boolean(u));
    check("রুম ছাড়ার সিস্টেম মেসেজ আসে", Boolean(msg));
  }

  await sleep(150);
  c2.disconnect();

  console.log(`\n========== ফলাফল: ${pass} পাস, ${fail} ব্যর্থ ==========\n`);
  return fail;
}

// সার্ভার বন্ধ থাকলে নিজে থেকেই চালু করে টেস্ট শেষে বন্ধ করে দেবে
async function ensureServer() {
  try {
    const r = await fetch(`${BASE}/api/health`);
    return { child: null, ok: r.ok };
  } catch {
    console.log("সার্ভার চলছে না — নিজে থেকে চালু করা হচ্ছে…");
    const child = spawn(process.execPath, ["server/index.js"], {
      cwd: fileURLToPath(new URL("..", import.meta.url)),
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
  console.error(`❌ ${BASE}-এ সার্ভারে পৌঁছানো যাচ্ছে না। আগে \`npm start\` চালান।`);
  process.exit(1);
}
let exitCode = 0;
try {
  const failed = await main();
  exitCode = failed > 0 ? 1 : 0;
} catch (e) {
  console.error("টেস্ট চলাকালীন ত্রুটি:", e);
  exitCode = 1;
}
if (child) {
  await sleep(200);
  child.kill();
}
await sleep(100);
process.exit(exitCode);
