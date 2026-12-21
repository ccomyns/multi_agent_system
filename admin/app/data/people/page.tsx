import { ArrowLeft, ArrowUpRight, GraduationCap, School } from "lucide-react";
import Link from "next/link";
import library from "@/components/library.module.css";
import styles from "../data.module.css";

export const metadata = { title: "People · Research Control" };

const groups = [
  ["uva-pkp", "UVA PKP", GraduationCap, "Graduation years, employers and job titles as of August 2024."],
  ["nccs", "NCCS", School, "Read personal and professional updates from NCCS alumni."],
] as const;

export default function PeoplePage() {
  return (
    <main className={`app-shell ${library.main}`}>
      <div className={library.content}>
        <header className={library.header}>
          <div className={library.heading}>
            <h1>People</h1>
          </div>
        </header>
        <div className={styles.bar}>
          <Link href="/data">
            <ArrowLeft size={16} />
            Data Library
          </Link>
        </div>
        <div className={styles.grid}>
          {groups.map(([slug, name, Icon, description]) => (
            <Link
              key={slug}
              prefetch={false}
              href={`/data/people/${slug}`}
              className={`${library.card} ${styles.dataset}`}
            >
              <span className={styles.icon}>
                <Icon size={24} aria-hidden />
              </span>
              <ArrowUpRight size={19} aria-hidden />
              <h2>{name}</h2>
              <p>{description}</p>
            </Link>
          ))}
        </div>
      </div>
    </main>
  );
}
