import { ArrowLeft, BrushCleaning, Database, Pickaxe, X } from "lucide-react";
import Link from "next/link";
import { useRef } from "react";

import chat from "../../slides/composer.module.css";
import styles from "./project-chooser.module.css";

export function ProjectChooser() {
  return (
    <main className={`app-shell ${chat.page}`}>
      <header className={styles.header}>
        <Link href="/software">
          <ArrowLeft size={16} aria-hidden /> Data Engineering Library
        </Link>
        <h1>New Project</h1>
      </header>
      <div className={chat.center}>
        <div className={styles.choices}>
          <Link href="/software/new?pipeline=miner">
            <Pickaxe size={36} strokeWidth={1.6} aria-hidden />
            Data Miner
          </Link>
          <Link href="/software/new?pipeline=cleaner">
            <BrushCleaning size={36} strokeWidth={1.6} aria-hidden />
            Data Cleaner
          </Link>
        </div>
      </div>
    </main>
  );
}

export function DataCleaner() {
  const picker = useRef<HTMLDialogElement>(null);
  return (
    <main className={`app-shell ${chat.page}`}>
      <Link className={chat.back} href="/software/new">
        <ArrowLeft size={16} aria-hidden /> New Project
      </Link>
      <div className={chat.center}>
        <h1>Data Cleaner</h1>
        <div className={chat.box}>
          <textarea rows={4} aria-label="Data cleaning instructions"
            placeholder="How would you like to clean your data?" />
          <button className={chat.control} type="button" aria-haspopup="dialog"
            onClick={() => picker.current?.showModal()}>
            <Database size={16} aria-hidden /> Select Your Data Source
          </button>
        </div>
      </div>
      <dialog ref={picker} className={`${chat.dialog} ${styles.picker}`} aria-label="Select Your Data Source">
        <button type="button" aria-label="Close data source picker" onClick={() => picker.current?.close()}>
          <X size={20} aria-hidden />
        </button>
      </dialog>
    </main>
  );
}
