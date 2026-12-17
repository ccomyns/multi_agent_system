import { useState } from "react";
import { Preview } from "./native-slide";
import { orbit, saveTheme } from "./themes";
import styles from "./composer.module.css";

export function TemplateDesigner({ onDone }: { onDone: () => void }) {
  const [draft, setDraft] = useState({ ...orbit, name: "", author: "" });
  const [error, setError] = useState("");

  function create() {
    if (!draft.name.trim()) return;
    try {
      const theme = { ...draft, id: crypto.randomUUID(), name: draft.name.trim() };
      saveTheme(theme);
      onDone();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Couldn’t save the template in this browser.");
    }
  }

  return (
    <div className={styles.designer}>
        {error && <p role="alert">{error}</p>}
        <label>Template name<input value={draft.name} maxLength={60} placeholder="Name your template"
          onChange={event => setDraft({ ...draft, name: event.target.value })} /></label>
        <label>Author<input value={draft.author} maxLength={80}
          onChange={event => setDraft({ ...draft, author: event.target.value })} /></label>
        {(["ink", "paper", "accent"] as const).map(key => (
          <label key={key}>{key[0].toUpperCase() + key.slice(1)}
            <input type="color" value={draft[key]} onChange={event => setDraft({ ...draft, [key]: event.target.value })} />
          </label>
        ))}
        <Preview theme={draft} />
        <p>Saved in this browser only.</p>
        <button type="button" className={styles.control} onClick={onDone}>Cancel</button>
        <button type="button" className={styles.control} disabled={!draft.name.trim()} onClick={create}>Save Template</button>
      </div>
  );
}
