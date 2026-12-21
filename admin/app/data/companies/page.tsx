import { ArrowLeft, ArrowUpRight, ChartNoAxesCombined, Building2, Landmark } from "lucide-react";
import Link from "next/link";
import library from "@/components/library.module.css";
import styles from "../data.module.css";
import { directories } from "@/lib/directories";

export const metadata = { title: "Companies · Research Control" };
const choices = [
  ["public", ChartNoAxesCombined, "Browse listings, financials and SEC filings."],
  ["private", Building2, "Explore company status, investors and funding history."],
  ["firms", Landmark, "View investment firms and their portfolio companies."],
] as const;

export default function CompaniesPage() {
  return (
    <main className={`app-shell ${library.main}`}>
      <div className={library.content}>
        <header className={library.header}>
          <div className={library.heading}>
            <h1>Companies</h1>
          </div>
        </header>
        <div className={styles.bar}>
          <Link href="/data">
            <ArrowLeft size={16} />
            Data Library
          </Link>
        </div>
        <div className={styles.grid}>
          {choices.map(([kind, Icon, description]) => (
            <Link key={kind} href={`/data/companies/${kind}`} className={`${library.card} ${styles.dataset}`}>
              <span className={styles.icon}>
                <Icon size={24} aria-hidden />
              </span>
              <ArrowUpRight size={19} aria-hidden />
              <h2>{directories[kind]}</h2>
              <p>{description}</p>
            </Link>
          ))}
        </div>
      </div>
    </main>
  );
}
