import { useCallback, useEffect, useRef, useState } from "react";
import { fmtBytes } from "../lib/format.js";
import {
  XIcon,
  LinkIcon,
  UploadIcon,
  CaptionsIcon,
  FileTextIcon,
  TrashIcon,
  AlertCircleIcon,
  CheckCircleIcon,
  YoutubeIcon,
  DriveIcon,
  GlobeIcon,
  InfoIcon,
  Spinner,
} from "./Icons.jsx";

const TABS = [
  { id: "link", label: "Paste a link", icon: LinkIcon },
  { id: "upload", label: "Upload video", icon: UploadIcon },
  { id: "subtitles", label: "Subtitles", icon: CaptionsIcon },
];

const VIDEO_EXTENSIONS = ["mp4", "webm", "mkv", "mov", "m4v", "ogv", "ogg", "avi", "ts", "3gp", "mpg", "mpeg", "wmv", "flv"];
const LINK_EXAMPLES = [
  { icon: YoutubeIcon, label: "YouTube", sample: "https://www.youtube.com/watch?v=…" },
  { icon: DriveIcon, label: "Google Drive", sample: "https://drive.google.com/file/d/FILE_ID/view" },
  { icon: GlobeIcon, label: "MP4 / WebM link", sample: "https://example.com/video.mp4" },
  { icon: GlobeIcon, label: "HLS stream", sample: "https://example.com/live/stream.m3u8" },
];

function fileExt(name) {
  const m = String(name || "").toLowerCase().match(/\.([a-z0-9]{1,6})$/);
  return m ? m[1] : "";
}

export default function MediaPicker({
  open,
  initialTab = "link",
  onClose,
  roomCode,
  token,
  socket,
  showToast,
  canControl,
  subtitles,
  maxUploadMb,
}) {
  const [tab, setTab] = useState(initialTab);
  const [closing, setClosing] = useState(false);

  /* ---- link tab ---- */
  const [link, setLink] = useState("");
  const [linkBusy, setLinkBusy] = useState(false);
  const [linkError, setLinkError] = useState("");

  /* ---- upload video tab ---- */
  const [videoFile, setVideoFile] = useState(null);
  const [videoError, setVideoError] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadPct, setUploadPct] = useState(0);
  const [uploadedBytes, setUploadedBytes] = useState(0);
  const xhrRef = useRef(null);
  const videoInputRef = useRef(null);
  const videoReqRef = useRef(0); // guards stale upload callbacks

  /* ---- subtitles tab ---- */
  const [subFile, setSubFile] = useState(null);
  const [subBusy, setSubBusy] = useState(false);
  const [subError, setSubError] = useState("");
  const subInputRef = useRef(null);

  const resetUpload = useCallback(() => {
    videoReqRef.current += 1;
    try {
      xhrRef.current?.abort?.();
    } catch {}
    xhrRef.current = null;
    setUploading(false);
    setUploadPct(0);
    setUploadedBytes(0);
  }, []);

  // Reset transient state whenever the modal opens
  useEffect(() => {
    if (!open) return;
    setTab(initialTab || "link");
    setLink("");
    setLinkError("");
    setLinkBusy(false);
    setVideoFile(null);
    setVideoError("");
    setDragOver(false);
    setSubFile(null);
    setSubError("");
    setSubBusy(false);
    resetUpload();
  }, [open, initialTab, resetUpload]);

  // Abort any in-flight upload when the modal closes or unmounts
  useEffect(() => {
    if (open) setClosing(false);
    if (!open) return;
    return () => resetUpload();
  }, [open, resetUpload]);

  // Escape to close + lock background scroll
  useEffect(() => {
    if (!open) return;
    function onKey(e) {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose?.();
      }
    }
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  if (!open) return null;

  function requestClose() {
    if (uploading) {
      const ok = window.confirm("An upload is still in progress. Cancel the upload and close?");
      if (!ok) return;
      resetUpload();
    }
    setClosing(true);
    onClose?.();
  }

  /* ---------------- link ---------------- */

  function handleLinkSubmit(e) {
    e.preventDefault();
    const raw = link.trim();
    if (!raw || linkBusy) return;
    setLinkBusy(true);
    setLinkError("");
    socket.emit("movie:change", { url: raw }, (res) => {
      setLinkBusy(false);
      if (res?.ok) {
        setLink("");
        showToast?.("Video loaded for everyone");
        onClose?.();
      } else {
        setLinkError(res?.error || "Couldn't load that link. Check it and try again.");
      }
    });
  }

  /* ---------------- upload video ---------------- */

  function pickVideoFile(file) {
    setVideoError("");
    if (!file) return;
    const ext = fileExt(file.name);
    if (!VIDEO_EXTENSIONS.includes(ext)) {
      setVideoError("Unsupported file type. Choose an MP4, WebM, MOV, MKV, M4V, OGV or AVI video.");
      return;
    }
    if (maxUploadMb && file.size > maxUploadMb * 1024 * 1024) {
      setVideoError(`That file is ${fmtBytes(file.size)} — over the ${maxUploadMb} MB upload limit.`);
      return;
    }
    setVideoFile(file);
  }

  function handleVideoInput(e) {
    pickVideoFile(e.target.files?.[0] || null);
    e.target.value = "";
  }

  function startVideoUpload() {
    if (!videoFile || uploading) return;
    if (!token) {
      setVideoError("Your session expired. Refresh the page and rejoin the room, then try again.");
      return;
    }
    setVideoError("");
    setUploading(true);
    setUploadPct(0);
    setUploadedBytes(0);
    const reqId = ++videoReqRef.current;

    const xhr = new XMLHttpRequest();
    xhrRef.current = xhr;
    xhr.open("POST", `/api/upload/video?room=${encodeURIComponent(roomCode)}&name=${encodeURIComponent(videoFile.name)}`);
    xhr.setRequestHeader("x-member-token", token);
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.responseType = "text";

    xhr.upload.onprogress = (ev) => {
      if (reqId !== videoReqRef.current) return;
      if (ev.lengthComputable && ev.total > 0) {
        setUploadPct(Math.min(100, Math.round((ev.loaded / ev.total) * 100)));
        setUploadedBytes(ev.loaded);
      }
    };
    xhr.onload = () => {
      if (reqId !== videoReqRef.current) return;
      xhrRef.current = null;
      let json = null;
      try {
        json = JSON.parse(xhr.responseText || "{}");
      } catch {}
      if (xhr.status >= 200 && xhr.status < 300 && json?.ok) {
        setUploading(false);
        setUploadPct(100);
        const uploadedName = json.data?.movie?.name || videoFile.name;
        setVideoFile(null);
        showToast?.(`"${uploadedName}" uploaded — now playing for everyone`);
        onClose?.();
      } else {
        setUploading(false);
        setVideoError(json?.error?.message || `Upload failed (HTTP ${xhr.status}). Please try again.`);
      }
    };
    xhr.onerror = () => {
      if (reqId !== videoReqRef.current) return;
      xhrRef.current = null;
      setUploading(false);
      setVideoError("Upload failed — the connection dropped. Check your network and try again.");
    };
    xhr.onabort = () => {
      if (reqId !== videoReqRef.current) return;
      xhrRef.current = null;
      setUploading(false);
      setUploadPct(0);
      setUploadedBytes(0);
    };
    xhr.send(videoFile);
  }

  function cancelUpload() {
    resetUpload();
    showToast?.("Upload cancelled");
  }

  /* ---------------- subtitles ---------------- */

  function pickSubFile(file) {
    setSubError("");
    if (!file) return;
    const ext = fileExt(file.name);
    if (!["srt", "vtt"].includes(ext)) {
      setSubError("Subtitle files must be .srt or .vtt.");
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setSubError("That subtitle file is too large (max 2 MB).");
      return;
    }
    setSubFile(file);
  }

  function handleSubInput(e) {
    pickSubFile(e.target.files?.[0] || null);
    e.target.value = "";
  }

  async function uploadSubtitle() {
    if (!subFile || subBusy) return;
    if (!token) {
      setSubError("Your session expired. Refresh the page and rejoin the room, then try again.");
      return;
    }
    setSubBusy(true);
    setSubError("");
    try {
      const res = await fetch(`/api/upload/subtitle?room=${encodeURIComponent(roomCode)}&name=${encodeURIComponent(subFile.name)}`, {
        method: "POST",
        headers: { "x-member-token": token, "Content-Type": "application/octet-stream" },
        body: subFile,
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.ok) {
        setSubFile(null);
        showToast?.(`Subtitles "${json.data?.subtitle?.name || subFile.name}" added`);
      } else {
        setSubError(json?.error?.message || `Subtitle upload failed (HTTP ${res.status}).`);
      }
    } catch {
      setSubError("Network error while uploading the subtitle file. Please try again.");
    } finally {
      setSubBusy(false);
    }
  }

  function removeSubtitle(sub) {
    socket.emit("subtitle:remove", { id: sub.id }, (res) => {
      if (res?.ok) showToast?.(`Removed "${sub.name}"`);
      else showToast?.(res?.error || "Couldn't remove that subtitle track.");
    });
  }

  const currentSubs = Array.isArray(subtitles) ? subtitles : [];

  return (
    <div
      className={`modal-backdrop ${closing ? "closing" : ""}`}
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) requestClose();
      }}
    >
      <div className="modal" role="dialog" aria-modal="true" aria-label="Add a video">
        <div className="modal-head">
          <div>
            <h2>Add a video</h2>
            <p>Everyone in the room will see it at the same time.</p>
          </div>
          <button type="button" className="icon-btn subtle" onClick={requestClose} aria-label="Close" title="Close">
            <XIcon size={20} />
          </button>
        </div>

        <div className="tabs" role="tablist" aria-label="Video source">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className={`tab ${tab === id ? "active" : ""}`}
              onClick={() => !uploading && setTab(id)}
              disabled={uploading && tab !== id}
            >
              <Icon size={17} />
              {label}
            </button>
          ))}
        </div>

        {!canControl && (
          <div className="alert error">
            <AlertCircleIcon size={18} />
            <span>Only the host can add or change videos while host-only mode is on.</span>
          </div>
        )}

        {/* ---------------- Link tab ---------------- */}
        {tab === "link" && (
          <div className="tab-panel" role="tabpanel">
            <form onSubmit={handleLinkSubmit} className="picker-form">
              <label className="field">
                <span className="field-label">Video link or Google Drive file ID</span>
                <input
                  value={link}
                  onChange={(e) => {
                    setLink(e.target.value);
                    setLinkError("");
                  }}
                  placeholder="https://www.youtube.com/watch?v=…"
                  autoComplete="off"
                  spellCheck={false}
                  autoFocus
                  disabled={linkBusy || !canControl}
                />
              </label>

              {linkError && (
                <div className="alert error" role="alert">
                  <AlertCircleIcon size={18} />
                  <span>{linkError}</span>
                </div>
              )}

              <button type="submit" className="btn primary full" disabled={!link.trim() || linkBusy || !canControl}>
                {linkBusy ? (
                  <>
                    <Spinner size={17} /> Checking the link…
                  </>
                ) : (
                  <>
                    <LinkIcon size={17} /> Load video
                  </>
                )}
              </button>
            </form>

            <div className="picker-help">
              <h4>
                <InfoIcon size={15} /> Supported sources
              </h4>
              <ul>
                {LINK_EXAMPLES.map(({ icon: Icon, label, sample }) => (
                  <li key={label}>
                    <span className="help-source">
                      <Icon size={15} /> {label}
                    </span>
                    <code>{sample}</code>
                  </li>
                ))}
              </ul>
              <p>
                Google Drive files must be shared with <strong>“Anyone with the link”</strong>. Folders, private files and
                Google Docs/Sheets can't be played.
              </p>
            </div>
          </div>
        )}

        {/* ---------------- Upload tab ---------------- */}
        {tab === "upload" && (
          <div className="tab-panel" role="tabpanel">
            {videoError && (
              <div className="alert error" role="alert">
                <AlertCircleIcon size={18} />
                <span>{videoError}</span>
              </div>
            )}

            {!uploading && !videoFile && (
              <label
                className={`dropzone ${dragOver ? "drag-over" : ""} ${!canControl ? "disabled" : ""}`}
                onDragOver={(e) => {
                  if (!canControl) return;
                  e.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => {
                  if (!canControl) return;
                  e.preventDefault();
                  setDragOver(false);
                  pickVideoFile(e.dataTransfer?.files?.[0] || null);
                }}
              >
                <input
                  ref={videoInputRef}
                  type="file"
                  accept="video/*,.mkv,.avi,.mov,.m4v,.webm,.ogv,.ts,.mpg,.mpeg,.wmv,.flv"
                  onChange={handleVideoInput}
                  disabled={!canControl}
                />
                <span className="dropzone-icon">
                  <UploadIcon size={26} />
                </span>
                <strong>Drop a video here, or click to browse</strong>
                <span className="dropzone-sub">
                  MP4, WebM, MOV, MKV, M4V or AVI{maxUploadMb ? ` · up to ${maxUploadMb} MB` : ""}
                </span>
                <span className="dropzone-sub">Your file stays on this server and plays for everyone in the room.</span>
              </label>
            )}

            {videoFile && !uploading && (
              <div className="file-card">
                <span className="file-card-icon">
                  <FileTextIcon size={22} />
                </span>
                <div className="file-card-meta">
                  <strong title={videoFile.name}>{videoFile.name}</strong>
                  <span>
                    {fmtBytes(videoFile.size)} · will replace the current video for everyone
                  </span>
                </div>
                <div className="file-card-actions">
                  <button
                    type="button"
                    className="icon-btn subtle"
                    onClick={() => {
                      setVideoFile(null);
                      setVideoError("");
                    }}
                    title="Remove file"
                    aria-label="Remove file"
                  >
                    <TrashIcon size={18} />
                  </button>
                  <button type="button" className="btn primary" onClick={startVideoUpload} disabled={!canControl}>
                    <UploadIcon size={17} /> Upload &amp; play
                  </button>
                </div>
              </div>
            )}

            {uploading && videoFile && (
              <div className="upload-progress-card">
                <div className="file-card">
                  <span className="file-card-icon">
                    <FileTextIcon size={22} />
                  </span>
                  <div className="file-card-meta">
                    <strong title={videoFile.name}>{videoFile.name}</strong>
                    <span>
                      {fmtBytes(uploadedBytes)} of {fmtBytes(videoFile.size)} · {uploadPct}%
                    </span>
                  </div>
                </div>
                <div className="progress-bar lg" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={uploadPct}>
                  <span style={{ width: `${uploadPct}%` }} />
                </div>
                <div className="upload-progress-foot">
                  <span>
                    {uploadPct >= 100 ? "Finishing up and switching everyone to your video…" : "Uploading — keep this tab open."}
                  </span>
                  <button type="button" className="btn ghost small" onClick={cancelUpload}>
                    Cancel
                  </button>
                </div>
              </div>
            )}

            <div className="picker-help">
              <h4>
                <CheckCircleIcon size={15} /> Good to know
              </h4>
              <ul className="plain-list">
                <li>MP4 (H.264 + AAC) plays smoothly in every browser. MKV, AVI and MOV support varies by browser.</li>
                <li>Uploads restart if the server restarts — for very large files, a direct link or Drive link is a better fit.</li>
                <li>Uploading a new video replaces the current one and resets playback for the whole room.</li>
              </ul>
            </div>
          </div>
        )}

        {/* ---------------- Subtitles tab ---------------- */}
        {tab === "subtitles" && (
          <div className="tab-panel" role="tabpanel">
            {subError && (
              <div className="alert error" role="alert">
                <AlertCircleIcon size={18} />
                <span>{subError}</span>
              </div>
            )}

            {currentSubs.length > 0 ? (
              <ul className="sub-list">
                {currentSubs.map((sub, i) => (
                  <li key={sub.id} className="sub-item">
                    <span className="sub-item-icon">
                      <CaptionsIcon size={18} />
                    </span>
                    <div className="sub-item-meta">
                      <strong>
                        {sub.name} {i === 0 && <em className="sub-tag">default</em>}
                      </strong>
                      <span>{sub.uploaded_by ? `Added by ${sub.uploaded_by}` : "Subtitle track"}</span>
                    </div>
                    {canControl && (
                      <button
                        type="button"
                        className="icon-btn subtle"
                        onClick={() => removeSubtitle(sub)}
                        title="Remove subtitles"
                        aria-label={`Remove ${sub.name}`}
                      >
                        <TrashIcon size={17} />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <div className="sub-empty">
                <CaptionsIcon size={22} />
                <span>No subtitle files yet. Upload an .srt or .vtt file to add captions.</span>
              </div>
            )}

            <div className="sub-upload-row">
              <input
                ref={subInputRef}
                type="file"
                accept=".srt,.vtt,text/vtt,application/x-subrip"
                onChange={handleSubInput}
                style={{ display: "none" }}
              />
              <button
                type="button"
                className="btn ghost"
                onClick={() => subInputRef.current?.click()}
                disabled={subBusy || !canControl}
              >
                <FileTextIcon size={17} /> {subFile ? "Choose a different file" : "Choose .srt or .vtt file"}
              </button>
              {subFile && (
                <span className="sub-file-name">
                  <CheckCircleIcon size={15} /> {subFile.name} ({fmtBytes(subFile.size)})
                </span>
              )}
              {subFile && (
                <button type="button" className="btn primary" onClick={uploadSubtitle} disabled={subBusy || !canControl}>
                  {subBusy ? (
                    <>
                      <Spinner size={16} /> Uploading…
                    </>
                  ) : (
                    <>
                      <UploadIcon size={17} /> Add subtitles
                    </>
                  )}
                </button>
              )}
            </div>

            <div className="picker-help">
              <h4>
                <InfoIcon size={15} /> How subtitles work
              </h4>
              <ul className="plain-list">
                <li>SRT files are converted to WebVTT automatically so browsers can display them.</li>
                <li>Use the CC button in the player controls to turn subtitles on, switch tracks or turn them off.</li>
                <li>Custom subtitle files work with uploaded videos, Google Drive files and direct links. For YouTube videos, use YouTube's own CC button.</li>
                {!canControl && <li>Only the host can upload or remove files while host-only mode is on.</li>}
              </ul>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
