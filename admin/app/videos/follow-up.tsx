"use client";

import { ArrowUp } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import styles from "../slides/composer.module.css";

export function FollowUp({ parentId }: { parentId?: string }) {
  const router = useRouter();
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");

  async function send() {
    if (!parentId || !message.trim() || sending) return;
    setSending(true);
    setError("");
    try {
      const response = await fetch("/api/videos/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ parentId, brief: message.trim() }),
      });
      const job = await response.json();
      if (!response.ok) throw Error(job.error || "Could not start the edit.");
      router.push("/videos/jobs/" + job.id);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not start the edit.",
      );
      setSending(false);
    }
  }

  return (
    <form
      className={styles.followUp}
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      {error && <p role="alert">{error}</p>}
      <div className={styles.box}>
        <textarea
          rows={2}
          aria-label="Video edits"
          placeholder="What would you like to change?"
          maxLength={16000}
          value={message}
          disabled={!parentId || sending}
          onChange={(event) => setMessage(event.target.value)}
          onKeyDown={(event) => {
            if (
              event.key === "Enter" &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              void send();
            }
          }}
        />
        <div className={styles.toolbar}>
          <small role="status">
            {sending
              ? "Starting the edit…"
              : parentId
                ? "Sends your changes as a new video version"
                : "You can send edits when the video is ready."}
          </small>
          <button
            type="submit"
            className={styles.send}
            aria-label="Send video edits"
            disabled={!parentId || !message.trim() || sending}
          >
            <ArrowUp size={20} />
          </button>
        </div>
      </div>
    </form>
  );
}
