"use client";

import { X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  isSoftwarePrompts, MAX_SYSTEM_PROMPT_LENGTH, systemPromptError,
  type SoftwarePromptRole, type SoftwarePrompts,
} from "@/lib/software-prompts";

const labels = { orchestrator: "ORCHESTRATOR SYSTEM PROMPT", subagent: "SUBAGENT SYSTEM PROMPT" };

function PromptDialog({ role, value, onClose, onSave }: {
  role: SoftwarePromptRole; value: string; onClose: () => void;
  onSave: (role: SoftwarePromptRole, prompt: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState(value);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);

  async function save() {
    const invalid = systemPromptError(draft);
    if (invalid) { setError(invalid); return; }
    setSaving(true);
    setError(null);
    try {
      const response = await fetch("/api/software-prompts", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role, prompt: draft }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not save the system prompt.");
      onSave(role, draft);
      onClose();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save the system prompt.");
    } finally { setSaving(false); }
  }

  return (
    <dialog ref={dialog} className="software-system-prompt-dialog" aria-labelledby="system-prompt-title"
      onCancel={(event) => { event.preventDefault(); if (!saving) onClose(); }}>
      <header>
        <h2 id="system-prompt-title">{labels[role]}</h2>
        <button type="button" className="system-prompt-close" aria-label="Close without saving"
          disabled={saving} onClick={onClose}><X size={22} /></button>
      </header>
      <p>Saved instructions apply to future jobs. Closing without Save discards your edits.</p>
      <p className="system-prompt-template-help">Values in double braces are filled in for each job.</p>
      <textarea aria-label={labels[role]} value={draft} spellCheck={false}
        maxLength={MAX_SYSTEM_PROMPT_LENGTH} disabled={saving}
        onChange={(event) => { setDraft(event.target.value); setError(null); }} />
      {error && <p className="system-prompt-error" role="alert">{error}</p>}
      <footer>
        <span>{draft.length.toLocaleString()} / {MAX_SYSTEM_PROMPT_LENGTH.toLocaleString()}</span>
        <button type="button" className="software-builder-submit" disabled={saving || !draft.trim()}
          onClick={() => void save()}>{saving ? "Saving…" : "Save"}</button>
      </footer>
    </dialog>
  );
}

export function SoftwarePromptEditors({ onChange, disabled }: {
  onChange: (value: SoftwarePrompts | null) => void; disabled: boolean;
}) {
  const [prompts, setPrompts] = useState<SoftwarePrompts | null>(null);
  const [editing, setEditing] = useState<SoftwarePromptRole | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const buttons = useRef<Partial<Record<SoftwarePromptRole, HTMLButtonElement | null>>>({});
  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/software-prompts", { cache: "no-store" });
      const payload: unknown = await response.json();
      if (!response.ok || !isSoftwarePrompts(payload)) throw new Error("Could not load system prompts.");
      setPrompts(payload);
      setError(null);
      onChange(payload);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load system prompts.");
      onChange(null);
    }
  }, [onChange]);
  useEffect(() => { void load(); }, [load]);
  function close() {
    const role = editing;
    setEditing(null);
    if (role) requestAnimationFrame(() => buttons.current[role]?.focus());
  }

  return (
    <div className="software-system-prompt-controls">
      <div className="software-system-prompt-buttons">
        {(["orchestrator", "subagent"] as const).map((role) => (
          <button key={role} ref={(button) => { buttons.current[role] = button; }}
            type="button" disabled={disabled || !prompts} onClick={() => { setNotice(""); setEditing(role); }}>
            {labels[role]}
          </button>
        ))}
      </div>
      {!prompts && !error && <p role="status">Loading system prompts…</p>}
      {error && <p className="system-prompt-error" role="alert">{error} <button type="button" onClick={() => void load()}>Retry</button></p>}
      {notice && <p role="status">{notice}</p>}
      {editing && prompts && <PromptDialog key={editing} role={editing} value={prompts[editing]}
        onClose={close} onSave={(role, prompt) => {
          const updated = { ...prompts, [role]: prompt };
          setPrompts(updated); onChange(updated); setNotice("System prompt saved for future jobs.");
        }} />}
    </div>
  );
}
