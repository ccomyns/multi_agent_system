import { Plus, Search } from "lucide-react";
import Link from "next/link";
import styles from "./library.module.css";

type LibraryHeaderProps = {
  title: string;
  item: string;
  count?: number;
  query: string;
  onSearch: (query: string) => void;
  href: string;
  action: string;
};

export function LibraryHeader({ title, item, count, query, onSearch, href, action }: LibraryHeaderProps) {
  const search = `Search ${item}s`;
  return (
    <header className={styles.header}>
      <div className={styles.heading}>
        <h1>{title}</h1>
        <p aria-live="polite">{count !== undefined && `${count} ${item}${count === 1 ? "" : "s"}`}</p>
      </div>
      <label className={styles.search}>
        <Search size={16} aria-hidden />
        <input type="search" placeholder={search} aria-label={search}
          value={query} onChange={event => onSearch(event.target.value)} />
      </label>
      <Link href={href} className={styles.create}><Plus size={17} aria-hidden />{action}</Link>
    </header>
  );
}
