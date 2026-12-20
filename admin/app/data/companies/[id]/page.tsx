import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { notFound } from "next/navigation";
import { companyPool } from "@/lib/company-db";
import { companyById } from "@/lib/company-search";
import library from "@/components/library.module.css";
import styles from "../../data.module.css";

const groups = [
  [
    "Overview",
    "company_id",
    "name",
    "sec_name",
    "primary_ticker",
    "primary_exchange",
    "listing_tier",
    "company_type",
    "website",
    "founded_year",
    "ipo_year",
    "employees",
    "employees_as_of",
  ],
  ["Classification", "sector", "industry", "nasdaq_sector", "nasdaq_industry", "sic", "sic_description"],
  [
    "Headquarters",
    "hq_street",
    "hq_city",
    "hq_region",
    "hq_postal_code",
    "hq_country",
    "phone",
    "hq_source",
    "us_based",
    "nasdaq_country",
    "country_conflict",
  ],
  [
    "Financials",
    "market_cap_usd",
    "market_cap_check",
    "market_cap_from_sec_shares_usd",
    "shares_outstanding",
    "shares_outstanding_as_of",
    "financials_currency",
    "revenue",
    "net_income",
    "financials_period_end",
    "total_assets",
    "total_assets_as_of",
    "financials_review",
    "financials_cik",
  ],
  [
    "Filings & identifiers",
    "cik",
    "predecessor_cik",
    "ein",
    "lei",
    "state_of_incorporation",
    "fiscal_year_end",
    "filer_category",
    "sec_reporting_status",
    "latest_annual_form",
    "latest_annual_filing_date",
    "latest_filing_date",
  ],
];

function fieldName(key: string) {
  return key
    .split("_")
    .map((word) => (/^(id|us|usd|ipo|sic|sec|hq|cik|ein|lei)$/.test(word) ? word.toUpperCase() : word))
    .join(" ");
}

export default async function CompanyPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ q?: string; page?: string }>;
}) {
  const { id } = await params;
  const company = await companyById(companyPool(), id);
  if (!company) notFound();
  const { q, page } = await searchParams;
  const back = { pathname: "/data/companies", query: { ...(q && { q }), ...(page && { page }) } };
  return (
    <main className={`app-shell ${library.main}`}>
      <div className={library.content}>
        <header className={library.header}>
          <div className={library.heading}>
            <h1>{company.name}</h1>
            <p>
              {[company.primary_ticker, company.primary_exchange, company.sector].filter(Boolean).join(" · ")}
            </p>
          </div>
          <Link href={back} className={library.create}>
            <ArrowLeft size={16} />
            Companies
          </Link>
        </header>
        <article className={styles.details}>
          {company.description && <p>{company.description}</p>}
          {groups.map(([title, ...keys]) => (
            <section key={title}>
              <h2>{title}</h2>
              <dl>
                {keys.map((key) => (
                  <div key={key}>
                    <dt>{fieldName(key)}</dt>
                    <dd>{company[key] ?? "—"}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </article>
      </div>
    </main>
  );
}
