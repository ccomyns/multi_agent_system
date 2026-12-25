import { LayoutTemplate, Plus, X } from "lucide-react";
import Link from "next/link";
import { isValidElement, type ReactElement, useRef } from "react";
import styles from "./library.module.css";

type LibraryHeaderProps = {
  title: string;
  item: string;
  count?: number;
  templates: ReactElement | readonly { id: string; title: string }[];
  href: string;
  action: string;
  actionIcon?: ReactElement;
  actionPending?: boolean;
};

export function LibraryHeader({ title, item, count, templates, href, action, actionIcon, actionPending }: LibraryHeaderProps) {
  const picker = useRef<HTMLDialogElement>(null);
  return (
    <header className={styles.header}>
      <div className={styles.heading}>
        <h1>{title}</h1>
        <p aria-live="polite">{count !== undefined && `${count} ${item}${count === 1 ? "" : "s"}`}</p>
      </div>
      <div className={styles.actions}>
        {isValidElement(templates) ? templates : <button type="button" className={styles.create} aria-haspopup="dialog" onClick={() => picker.current?.showModal()}>
          <LayoutTemplate size={17} aria-hidden />Templates
        </button>}
        {actionPending ? (
          <span className={styles.create} role="status">Checking…</span>
        ) : (
          <Link href={href} className={styles.create}>
            {actionIcon ?? <Plus size={17} aria-hidden />}{action}
          </Link>
        )}
      </div>
      {!isValidElement(templates) && <dialog ref={picker} className={styles.picker} aria-labelledby="template-title">
        <button type="button" aria-label="Close templates" onClick={() => picker.current?.close()}>
          <X size={18} aria-hidden />
        </button>
        <h2 id="template-title">Choose a {item} template</h2>
        {templates.map(template => (
          <Link key={template.id} href={`${href}?template=${template.id}`} onNavigate={() => picker.current?.close()}>
            {template.title}
          </Link>
        ))}
      </dialog>}
    </header>
  );
}
