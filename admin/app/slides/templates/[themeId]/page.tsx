"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Editor } from "../../editor";
import { TemplateDesigner } from "../../template-designer";
import { layouts, orbit, useThemes } from "../../themes";
import styles from "@/components/library.module.css";
import slide from "../../slides.module.css";

export default function TemplatePage() {
  const { themeId } = useParams<{ themeId: string }>();
  const router = useRouter();
  const themes = useThemes();
  if (themeId === "new") {
    return (
      <main className={`app-shell ${styles.main}`}>
        <div className={styles.content}>
          <div className={`${styles.card} ${slide.template}`}>
            <h1>New Template</h1>
            <TemplateDesigner onDone={() => router.push("/slides/templates")} />
          </div>
        </div>
      </main>
    );
  }
  if (themes === undefined) return null;
  const theme = (themes ?? [orbit]).find(item => item.id === themeId);
  if (!theme) return <main className="section-placeholder">Template unavailable in this browser.
    <Link href="/slides/templates">Back to Template Library</Link></main>;
  return <Editor key={theme.id} templateView initial={{
    id: "", title: theme.name, theme: "orbit", design: theme,
    slides: layouts(theme), brief: "", updatedAt: "",
  }} />;
}
