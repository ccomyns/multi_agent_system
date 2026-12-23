"use client";

import { GeneratedLibrary } from "./generated-library";
import { LayoutTemplate } from "lucide-react";
import { useState } from "react";
import Link from "next/link";
import { LibraryHeader } from "@/components/library-header";
import styles from "@/components/library.module.css";

export default function SlideLibrary() {
  const [cloudCount, setCloudCount] = useState(0);
  return (
    <div className="app-shell app-layout">
      <main className={styles.main}>
        <div className={styles.content}>
          <LibraryHeader title="Slide Library" item="deck" count={cloudCount}
            templates={<Link className={styles.create} href="/slides/templates">
              <LayoutTemplate size={17} aria-hidden />Templates
            </Link>}
            href="/slides/new" action="New Deck" />
          <GeneratedLibrary onCount={setCloudCount} />
        </div>
      </main>
    </div>
  );
}
