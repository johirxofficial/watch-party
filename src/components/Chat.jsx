import { useEffect, useRef, useState } from "react";
import { fmtClock } from "../lib/format.js";
import { ChatIcon, SendIcon, SmilePlusIcon, XIcon } from "./Icons.jsx";

const QUICK_REACTIONS = ["❤️", "😂", "😮", "🔥", "👏", "🎉"];
const MSG_EMOJIS = ["👍", "❤️", "😂", "😮", "😭", "🔥", "🎉", "👏"];

export default function Chat({ messages, you, onSend, onReact, onFloatingReaction, onClose }) {
  const [text, setText] = useState("");
  const [pickerFor, setPickerFor] = useState(null);
  const listRef = useRef(null);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length]);

  function handleSubmit(e) {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    onSend(t);
    setText("");
    setPickerFor(null);
  }

  const chatCount = messages.filter((m) => m.type === "chat").length;

  return (
    <div className="chat">
      <div className="chat-head">
        <div className="chat-title">
          <ChatIcon size={18} />
          <span>Live chat</span>
          <span className="chat-count">{chatCount}</span>
        </div>
        {onClose && (
          <button type="button" className="icon-btn subtle chat-close" onClick={onClose} title="Close chat" aria-label="Close chat">
            <XIcon size={18} />
          </button>
        )}
      </div>

      <div className="chat-list" ref={listRef} role="log" aria-live="polite">
        {messages.length === 0 && (
          <div className="chat-empty">
            <span className="chat-empty-icon">
              <ChatIcon size={26} />
            </span>
            <strong>No messages yet</strong>
            <p>Say hello while the video loads. Messages appear here for everyone in the room.</p>
          </div>
        )}

        {messages.map((m) => {
          if (m.type === "system") {
            return (
              <div key={m.id} className="msg-system">
                <span>{m.text}</span>
              </div>
            );
          }
          const mine = you && m.userId === you.id;
          const reactions = m.reactions || {};
          const entries = Object.entries(reactions).filter(([, users]) => users?.length);
          return (
            <div key={m.id} className={`msg ${mine ? "mine" : ""}`}>
              <div className="msg-avatar" style={{ background: m.color || "#b9a7f0" }}>
                {(m.name || "?").trim().charAt(0).toUpperCase()}
              </div>
              <div className="msg-body">
                <div className="msg-meta">
                  <span className="msg-name" style={{ color: m.color || "#f2a65a" }}>
                    {m.name}
                    {mine ? " (you)" : ""}
                  </span>
                  <span className="msg-time">{fmtClock(m.ts)}</span>
                  <button
                    type="button"
                    className={`react-toggle ${pickerFor === m.id ? "active" : ""}`}
                    onClick={() => setPickerFor(pickerFor === m.id ? null : m.id)}
                    title="Add a reaction"
                    aria-label="Add a reaction"
                  >
                    <SmilePlusIcon size={15} />
                  </button>
                </div>
                <div className="msg-text">{m.text}</div>

                {entries.length > 0 && (
                  <div className="msg-reactions">
                    {entries.map(([emoji, users]) => {
                      const active = users.some((u) => u.id === you?.id);
                      return (
                        <button
                          key={emoji}
                          type="button"
                          className={`reaction-chip ${active ? "active" : ""}`}
                          onClick={() => onReact(m.id, emoji)}
                          title={`${users.map((u) => u.name).join(", ")} — click to ${active ? "remove" : "add"} your reaction`}
                        >
                          <span className="reaction-chip-emoji">{emoji}</span>
                          <span>{users.length}</span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {pickerFor === m.id && (
                  <div className="msg-picker" role="menu" aria-label="Choose a reaction">
                    {MSG_EMOJIS.map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() => {
                          onReact(m.id, emoji);
                          setPickerFor(null);
                        }}
                        title={`React with ${emoji}`}
                      >
                        {emoji}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <form className="chat-form" onSubmit={handleSubmit}>
        <div className="quick-reactions">
          <span className="quick-label">Float a reaction</span>
          <div className="quick-btns">
            {QUICK_REACTIONS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                onClick={() => onFloatingReaction(emoji)}
                title={`Send ${emoji} across everyone's screen`}
                aria-label={`Send ${emoji} reaction`}
              >
                {emoji}
              </button>
            ))}
          </div>
        </div>
        <div className="chat-input-row">
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Type a message…"
            maxLength={1000}
            autoComplete="off"
            aria-label="Message"
          />
          <button type="submit" className="send-btn" disabled={!text.trim()} title="Send message" aria-label="Send message">
            <SendIcon size={18} />
          </button>
        </div>
      </form>
    </div>
  );
}
