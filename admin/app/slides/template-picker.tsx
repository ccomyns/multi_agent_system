import { Check, LayoutTemplate, Plus, X } from "lucide-react";
import { useRef, useState } from "react";
import { Preview } from "./native-slide";
import { orbit, useThemes, type Theme } from "./themes";
import styles from "./composer.module.css";

import { TemplateDesigner } from "./template-designer";

type Props = {
  className: string;
  selected?: Theme;
  onSelect: (theme: Theme) => void;
};

export function TemplatePicker({ className, selected, onSelect }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const themes = useThemes();
  const [creating, setCreating] = useState(false);

  function open() {
    setCreating(false);
    dialog.current?.showModal();
  }

  return <>
    <button type="button" className={className} aria-haspopup="dialog" onClick={open}>
      <LayoutTemplate size={16} aria-hidden />Templates
    </button>
    <dialog className={styles.dialog} ref={dialog} aria-labelledby="templates-heading">
      <div className={styles.heading}>
        <h2 id="templates-heading">{creating ? "Create Template" : "Templates"}</h2>
        <button type="button" aria-label="Close templates" onClick={() => dialog.current?.close()}><X size={20} /></button>
      </div>
      {themes === null && <p role="alert">Couldn’t load custom templates from this browser.</p>}
      {creating ? <TemplateDesigner onDone={() => setCreating(false)} /> : <>
        {(themes ?? [orbit]).map(option => (
          <button type="button" key={option.id} className={styles.row} aria-pressed={selected?.id === option.id}
            onClick={() => { dialog.current?.close(); onSelect(option); }}>
            <span className={styles.heading}><strong>{option.name}</strong>{selected?.id === option.id && <Check size={18} />}</span>
            <Preview theme={option} />
          </button>
        ))}
        <button type="button" className={`${styles.row} ${styles.add}`}
          onClick={() => setCreating(true)}>
          <Plus size={20} />Create Template
        </button>
      </>}
    </dialog>
  </>;
}
