# WatchParty

**Watch videos together, perfectly in sync.** WatchParty is a self-hosted watch-party web app:
create a room, share the invite link, and enjoy YouTube videos, public Google Drive files, direct
MP4/WebM links, HLS streams or videos uploaded straight from your device — with synchronised
playback, live chat, message reactions and floating emoji for everyone in the room.

Everything runs on your own machine. Rooms (and any videos or subtitles uploaded to them) are
automatically deleted after **24 hours without activity**.

---

## Features

- **Synchronised playback** — play, pause, seek or change speed and every player follows in real
  time, with automatic drift correction and a manual "Sync now" button.
- **Five kinds of video sources**
  - YouTube (watch links, `youtu.be`, Shorts, embeds, live links)
  - Public Google Drive files (links or bare file IDs, proxied with `Range` support for seeking)
  - Direct video links (`.mp4`, `.webm`, `.mov`, … — web pages are rejected automatically)
  - HLS live streams (`.m3u8`, played with hls.js or natively where supported)
  - **Local video uploads** from your phone or computer, with a progress bar and cancel button
- **Subtitles** — upload `.srt` or `.vtt` files (SRT is converted to WebVTT automatically); multiple
  tracks are supported, the CC button toggles them per viewer, and tracks can be removed by anyone
  allowed to control the room.
- **Control modes** — by default *everyone* can play, pause, seek, change the video, upload and
  manage subtitles; the host can switch the room to **host-only** mode at any time.
- **Host system** — the first person in the room is the host; if the host leaves, the next member
  is promoted automatically; the host can also transfer the role.
- **Live chat** — join/leave system messages, the last 200 messages are kept, and any message can
  be reacted to with an emoji (click again to remove it).
- **Floating reactions** — send 👍 ❤️ 😂 😮 😭 🔥 🎉 👏 and watch them float over the player with
  your name attached.
- **Always-visible player controls** — custom control bar below the video with SVG icons: play/pause,
  seek bar with buffered progress, volume/mute, playback speed (0.5×–2×), subtitles, fullscreen,
  and keyboard shortcuts.
- **Local uploads** — any video/audio file in a browser-friendly format, up to 4 GB by default.
- **Modern, responsive design** — dark cinema theme with English-only UI, SVG icon set, glass cards
  and a chat drawer on mobile.
- **24-hour auto-delete** — inactive empty rooms, their chat history and all uploaded files are
  removed automatically.

---

## Quick start

Requirements: **Node.js 18+** (tested on Node 22) and an internet connection for remote sources.

```bash
cd watch-party
npm install        # first time only
npm run build      # builds the frontend into dist/
npm start          # starts everything on http://localhost:3001
```

Open **http://localhost:3001** in your browser.

> **Dev mode** (with hot reload while editing): `npm run dev` — backend on `http://localhost:3001`,
> frontend on `http://localhost:5173` (Vite proxies `/api` and `/socket.io`). Open port **5173**.

### Environment variables (optional)

Copy `.env.example` to `.env` and adjust if needed (the server loads environment variables from the
shell; in dev mode Vite reads `PORT` from the environment as well):

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3001` | Server port |
| `HOST` | `0.0.0.0` | Bind address (`0.0.0.0` lets devices on your LAN connect) |
| `ROOM_TTL_HOURS` | `24` | Hours of inactivity before an empty room (and its uploads) is deleted (minimum 1) |
| `MAX_UPLOAD_MB` | `4096` | Maximum size of a single uploaded video in MB |

---

## How to use

1. Open **http://localhost:3001**, enter your name.
2. Optionally paste a video link (YouTube, Google Drive, direct MP4/WebM, HLS `.m3u8`) and set a
   room password, then click **Create room**. You can also create an empty room and add the video
   later.
3. On the room page, click **Copy invite link** (or share the room code) and send it to your
   friends. The host shares the screen or a local video file to watch together.
4. Friends open the link, enter their name (and password if set) and join the same room.
5. Anyone allowed to control the room can play/pause/seek or change the video. Use the **Change
   video** button to switch sources:
   - **Paste a link** — YouTube, Google Drive, direct video URL or HLS stream
   - **Upload video** — pick or drag & drop a local video file
   - **Subtitles** — add `.srt`/`.vtt` subtitle tracks or remove existing ones
6. Chat while watching, click the quick emoji buttons to float reactions over the player, or hover
   a message and click the reaction button to add an emoji to it.

### Keyboard shortcuts

| Key | Action |
|---|---|
| `Space` or `K` | Play / pause |
| `←` / `→` | Seek 5 seconds back / forward |
| `F` | Fullscreen |
| `M` | Mute / unmute |

Shortcuts are ignored while typing in the chat box or a form field.

---

## Watching with remote friends

### Same Wi-Fi / LAN

When the server starts it prints a **LAN URL** such as `http://172.16.155.22:3001`. Anyone on the
same network can open it. Note that the invite link copies the host name you are browsing with —
if you copied a `localhost` link, replace `localhost` with the LAN IP before sending it.

### Over the internet (Cloudflare Tunnel)

If `cloudflared` is installed, run in **another terminal** while the server is running:

```bash
npm run tunnel
# or directly:
cloudflared tunnel --url http://localhost:3001
```

Cloudflare prints a public URL like `https://xxxxxxxx-xxxx.trycloudflare.com`. Send friends the
tunnel URL followed by the room path, e.g. `https://xxxxxxxx-xxxx.trycloudflare.com/room/ABC123`.
The tunnel only works while that terminal stays open. `ngrok http 3001` works the same way.

> Anyone who knows the tunnel URL still needs the room code (and password, if set) to join. Set a
> room password when exposing the app to the public internet. On the free Cloudflare quick tunnel
> the URL changes every time you restart it.

---

## Video source requirements

### YouTube
Paste any common YouTube link (`youtube.com/watch?v=…`, `youtu.be/…`, `/shorts/…`, `/embed/…`,
`/live/…`). Playback uses the official YouTube IFrame player; custom subtitle tracks are not applied
to YouTube videos (use YouTube's own captions). The title and thumbnail are fetched via YouTube's
public oEmbed endpoint on a best-effort basis.

### Google Drive
- The file must be shared as **"Anyone with the link"** — private/restricted files return 403/404.
- Use a **file** link, not a folder link. Any of these formats work:
  `drive.google.com/file/d/ID/view`, `drive.google.com/open?id=ID`, `drive.google.com/uc?id=ID`,
  or just the file `ID`.
- **MP4 (H.264 + AAC)** plays in every browser; `.webm` works well; `.mkv`, `.avi`, `.mov` depend
  on the browser.
- Google Drive is not a CDN — popular files may hit quota limits and temporarily return 502; try
  again a bit later. Large files trigger Drive's virus-scan confirmation page, which the server
  handles automatically.

### Direct links & HLS
- Any URL that serves a video file directly works (`.mp4`, `.webm`, `.mov`, `.m4v`, `.ogv`, `.ogg`,
  `.ts`, `.mpg`, `.mpeg`, `.mkv`, `.avi`, `.3gp`, `.wmv`, `.flv`). The server performs a quick
  `HEAD` check to verify the link points to a video and rejects ordinary web pages.
- HLS playlists (`.m3u8`) are supported through hls.js (or natively on Safari/iOS). DASH (`.mpd`)
  is recognised but browser support is limited.
- Direct links must be publicly reachable without login. Links that require cookies or referer
  headers may fail.

### Local video uploads
- Allowed extensions: `mp4, webm, mkv, mov, m4v, ogv, ogg, avi, ts, 3gp, mpg, mpeg, wmv, flv`
  (the browser must be able to decode the codec — MP4/H.264 or WebM are the safest).
- Maximum size: `MAX_UPLOAD_MB` (default **4096 MB = 4 GB**).
- Files are streamed to disk under `uploads/<ROOMCODE>/up_<id>/video.<ext>` and served back with
  HTTP `Range` support so seeking works.
- Only the person uploading needs to stay connected during the upload; the file starts playing
  for everyone as soon as it finishes.
- Uploading a new video (or changing to a link) **deletes the previous uploaded video and all
  subtitle files** of that room.
- In **host-only** mode only the host can upload; in **everyone** mode any member can.

### Subtitles
- Accepted formats: `.srt` and `.vtt`, up to **2 MB** each. SRT timestamps are converted to
  WebVTT automatically.
- Files are stored as WebVTT under `uploads/<ROOMCODE>/subs/sub_<id>.vtt`.
- Multiple subtitle tracks are supported; the CC button on the player switches/selects the active
  track for **you only** (it is not synced with other viewers).
- Subtitle files are removed when the video changes, when the room is deleted, or when someone
  removes the track from the Subtitles tab.
- Custom subtitle tracks are not applied to YouTube videos.

---

## 24-hour auto-delete

- Each room stores `lastActivity`, updated on joins, leaves, chat, playback changes and uploads.
- A room that has **no connected members** and has been inactive for more than `ROOM_TTL_HOURS`
  (default 24 h) is deleted together with:
  - its chat history and metadata in `data/rooms.json`
  - every uploaded video and subtitle file in `uploads/<ROOMCODE>/`
- Cleanup runs when the server starts and then **every 5 minutes**.
- Orphaned folders in `uploads/` that don't belong to any known room are removed on startup.
- Rooms with someone currently connected are never pruned; the timer effectively starts once the
  room becomes empty again.
- The room page displays when the room will expire ("Deleted 24h after last activity").

---

## Tech stack & structure

- **Frontend:** React 18 + Vite 6 + React Router (`src/`)
- **Backend:** Node.js + Express 4 + Socket.IO 4 (`server/`), plain ESM JavaScript
- **Data:** `data/rooms.json` (rooms, movies, subtitles, playback state, last 200 chat messages)
- **Uploads:** `uploads/<ROOMCODE>/…` (served with Range support, never exposed statically)
- **Streaming:** Google Drive proxying logic ported from the `google-drive-api` project
  (`server/drive.js`); unlike serverless, there is no 60-second limit — files stream directly.

```text
watch-party/
├── server/
│   ├── index.js          Express API + Socket.IO + uploads + static dist/ serving
│   ├── rooms.js          Room/member/message state, tokens, 24h pruning, rooms.json persistence
│   ├── sources.js        Source resolution (YouTube/Drive/direct/HLS) + subtitle conversion
│   └── drive.js          Drive link parsing, metadata, Range streaming, confirm-form handling
├── src/
│   ├── pages/Home.jsx    Landing page: create / join a room
│   ├── pages/Room.jsx    Room page: socket wiring, members, host controls, picker, toasts
│   ├── components/
│   │   ├── Player.jsx    Native / HLS / YouTube player, sync engine, controls, subtitles, reactions
│   │   ├── MediaPicker.jsx  Modal: paste link / upload video / manage subtitles
│   │   ├── Chat.jsx      Chat, message reactions, quick floating emoji
│   │   └── Icons.jsx     SVG icon set
│   ├── lib/format.js     Time / byte / clipboard helpers
│   ├── socket.js         socket.io-client instance
│   └── App.jsx, main.jsx, styles.css
├── scripts/smoke-test.mjs  Automated backend smoke test
├── index.html, vite.config.js, package.json
├── .env.example, .gitignore
└── README.md
```

---

## REST API

| Method & route | Description |
|---|---|
| `GET /api/health` | Server status, version, room count, TTL and upload limit |
| `POST /api/rooms` | Create a room: `{ password?, movieUrl? }` → `{ ok, data: { code, movie } }` |
| `GET /api/rooms/:code` | Room summary before joining: exists, `hasPassword`, online count, movie name |
| `GET /api/drive/info?url=…` | Google Drive metadata (name, size, MIME, thumbnail) |
| `GET /api/drive/stream?url=…` | Google Drive stream (`Range` supported, `206 Partial Content`) |
| `POST /api/upload/video?room=CODE&name=FILE` | Upload a local video (raw request body, header `x-member-token`). Returns `{ ok, data: { movie } }` and broadcasts `movie:changed` |
| `POST /api/upload/subtitle?room=CODE&name=FILE` | Upload `.srt`/`.vtt` (raw body ≤ 2 MB, header `x-member-token`). Returns `{ ok, data: { subtitle, subtitles } }` and broadcasts `subtitles:updated` |
| `GET /api/uploads/:room/:folder/:file` | Serve an uploaded video or converted subtitle with `Range` support |

All errors use `{ ok: false, error: { code, message } }`. Uploads require the member token returned
by `room:join` (`you.token`), membership in the room, and host permission when the room is in
`host-only` mode.

---

## Socket.IO events

**Client → server**

- `room:join` `{ code, name, password?, userId }` → ack `{ ok, you: { id, name, color, isHost, token }, state }`
- `room:leave`
- `player:play` / `player:pause` / `player:seek` / `player:rate` — `{ time }` / `{ rate }`
- `sync:request` — asks the server to re-broadcast fresh sync state
- `user:buffering` `{ buffering }`
- `control:mode` `{ mode: "everyone" | "host-only" }` (host only)
- `host:transfer` `{ userId }` (host only)
- `movie:change` `{ url }` → resolves YouTube / Drive / direct / HLS links
- `subtitle:remove` `{ id }`
- `chat:send` `{ text }`
- `chat:react` `{ messageId, emoji }`
- `reaction:send` `{ emoji }`

**Server → client**

- `sync:state` `{ isPlaying, currentTime, playbackRate, updatedAt, serverTime }`
- `users:updated` `{ users, hostId, controlMode }`
- `chat:new`, `chat:reaction`, `reaction:new`
- `movie:changed` `{ movie, playback, subtitles }`
- `subtitles:updated` `{ subtitles }`
- `room:error` `{ message }`

**How sync works:** the server stores `{ isPlaying, currentTime, playbackRate, updatedAt }` and
sends `serverTime` with each update. Clients compute
`target = currentTime + ((serverTime - updatedAt) + localElapsed) / 1000 × playbackRate`
while playing, and correct drift when it exceeds ~0.75 s (native/HLS) or ~1.2 s (YouTube). Late
joiners and reconnecting members therefore land at the right position automatically.

Allowed reaction emojis: `👍 ❤️ 😂 😮 😭 🔥 🎉 👏`.

---

## Tests

```bash
npm run smoke
```

The smoke test covers 13 areas (about 106 checks): health & static build, Google Drive proxy with
Range requests, room creation & passwords, joining & host assignment, playback sync, chat &
reactions, all video sources (YouTube, direct MP4, HLS, Drive, invalid links), local video uploads
with auth/Range/replacement cleanup, subtitle upload & SRT→VTT conversion, host-only permissions,
host transfer & buffering, host auto-promotion on disconnect, and 24h auto-delete.

- If the server isn't running, the script starts one automatically on port 3001 (or `BASE_URL`).
- The auto-delete test runs in an **isolated temp copy** of `server/` with a patched 1.5 s TTL, so
  it never touches real data.
- The test creates extra rooms/uploads on the target server; delete `data/rooms.json` and `uploads/`
  afterwards if you want a clean slate.

---

## Limitations & troubleshooting

- **"Could not load video"** — make sure the file is public, the link points to a file (not a
  folder), and the browser supports the format (MP4/H.264 is the safest).
- **"Click to join playback" overlay** — browser autoplay policy; one click starts playback with
  sound at the room's current position.
- **Cannot change the video** — you may be in host-only mode; ask the host, or use the host
  control-mode selector in the top bar.
- **After a server restart** — rooms, videos, subtitles and chat are restored from
  `data/rooms.json`; playback starts paused at the saved position (if it was playing, state is
  preserved as paused).
- **Same room in multiple tabs** — each tab is treated as a separate member.
- **Password protection** is a light salted hash — fine for casual use, not bank-grade auth.
  Set a password when exposing the app publicly.
- **Uploaded files are stored on disk** — make sure there is enough free space under `uploads/`.
- **Large YouTube/Drive content** is subject to those platforms' own availability and quotas.

---

## Copyright

Only watch content you own or have permission to share. Streaming or re-distributing copyrighted
movies without authorisation may be illegal in your country. WatchParty does not host any content
except the files you choose to upload to your own server.
