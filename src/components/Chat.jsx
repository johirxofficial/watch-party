import { useEffect, useRef, useState } from "react";
import { fmtClock } from "../lib/format.js";

const QUICK_REACTIONS = ["👍", "❤️", "😂", "😮", "🔥", "🎉"];
const MSG_EMOJIS = ["👍", "❤️", "😂", "😮", "🔥"];

export default function Chat({ messages, you, onSend, onReact, onFloatingReaction }) {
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
        <span>💬 লাইভ চ্যাট</span>
        <span className="chat-count">{chatCount} মেসেজ</span>
      </div>

      <div className="chat-list" ref={listRef}>
        {messages.length === 0 && (
          <div className="chat-empty">এখনো কোনো মেসেজ নেই। প্রথম মেসেজটা আপনিই দিন! 👋</div>
        )}
        {messages.map((m) => {
          if (m.type === "system") {
            return (
              <div key={m.id} className="msg-system">
                {m.text}
              </div>
            );
          }
          const mine = you && m.userId === you.id;
          const reactions = m.reactions || {};
          const hasReactions = Object.keys(reactions).length > 0;
          return (
            <div key={m.id} className={`msg ${mine ? "mine" : ""}`}>
              <div className="msg-avatar" style={{ background: m.color || "#8b5cf6" }}>
                {(m.name || "?").trim().charAt(0)}
              </div>
              <div className="msg-body">
                <div className="msg-meta">
                  <span className="msg-name" style={{ color: m.color || "#c4b5fd" }}>
                    {m.name}
                    {mine ? " (আপনি)" : ""}
                  </span>
                  <span className="msg-time">{fmtClock(m.ts)}</span>
                  <button
                    type="button"
                    className="react-toggle"
                    onClick={() => setPickerFor(pickerFor === m.id ? null : m.id)}
                    title="এই মেসেজে রিঅ্যাকশন দিন"
                  >
                    😊+
                  </button>
                </div>
                <div className="msg-text">{m.text}</div>

                {hasReactions && (
                  <div className="msg-reactions">
                    {Object.entries(reactions).map(([emoji, users]) => {
                      const active = users.some((u) => u.id === you?.id);
                      return (
                        <button
                          key={emoji}
                          type="button"
                          className={`reaction-chip ${active ? "active" : ""}`}
                          onClick={() => onReact(m.id, emoji)}
                          title={users.map((u) => u.name).join(", ")}
                        >
                          {emoji} <span>{users.length}</span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {pickerFor === m.id && (
                  <div className="msg-picker">
                    {MSG_EMOJIS.map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() => {
                          onReact(m.id, emoji);
                          setPickerFor(null);
                        }}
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
          {QUICK_REACTIONS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              onClick={() => onFloatingReaction(emoji)}
              title="ভিডিওর ওপর ভাসমান রিঅ্যাকশন পাঠান"
            >
              {emoji}
            </button>
          ))}
          <span className="quick-label">ভাসমান রিঅ্যাকশন</span>
        </div>
        <div className="chat-input-row">
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="মেসেজ লিখুন…"
            maxLength={1000}
            autoComplete="off"
          />
          <button type="submit" className="btn primary" disabled={!text.trim()}>
            পাঠান
          </button>
        </div>
      </form>
    </div>
  );
}
