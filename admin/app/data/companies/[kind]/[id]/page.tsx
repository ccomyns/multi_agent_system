import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { notFound } from "next/navigation";
import { companyPool } from "@/lib/shared-db";
import { directories, isDirectory, label } from "@/lib/directories";
import { companyFilings, profile } from "@/lib/company-search";
import { Dashboard } from "./dashboard";
import { Filings } from "./filings";
import ui from "./dashboard.module.css";
import library from "@/components/library.module.css";
import styles from "../../../data.module.css";

const publicGroups = [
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
  params: Promise<{ id: string; kind: string }>;
  searchParams: Promise<{ q?: string; page?: string; tab?: string }>;
}) {
  const { id, kind } = await params;
  if (!isDirectory(kind)) notFound();
  const result = await profile(companyPool(), kind, id);
  if (!result) notFound();
  const { company, related } = result;
  const groups =
    kind === "public"
      ? publicGroups
      : kind === "private"
        ? [
            [
              "Overview",
              "company_id",
              "website",
              "other_names",
              "first_investment_year",
              "latest_investment_year",
            ],
            ["Status", "status", "status_confidence", "status_source", "status_evidence", "acquirer"],
          ]
        : [["Overview", "investment_firm_id", "firm_type", "website"]];
  const { q, page, tab } = await searchParams;
  const view = kind === "public" && (tab === "financials" || tab === "filings" || tab === "details")
    ? tab : "overview";
  const filings = view === "filings" ? await companyFilings(companyPool(), id) : null;
  const cik = String(company.cik ?? "").replace(/^CIK/i, "");
  const visibleGroups = groups.filter(([title]) => {
    if (view === "filings") return title === "Filings & identifiers";
    if (view === "financials") return title === "Financials";
    return true;
  });
  const back = { pathname: `/data/companies/${kind}`, query: { ...(q && { q }), ...(page && { page }) } };
  const pathname = `${back.pathname}/${encodeURIComponent(id)}`;
  const viewUrl = (tab: string) => ({
    pathname,
    query: tab === "overview" ? back.query : { ...back.query, tab },
  });
  return (
    <main className={`app-shell ${library.main}`}>
      <div className={library.content}>
        <header className={kind === "public" ? ui.header : library.header}>
          <div className={library.heading}>
            <h1>{company.name}</h1>
            <p>
              {kind !== "public"
                ? directories[kind]
                : [company.primary_ticker, company.primary_exchange, company.sector]
                    .filter(Boolean)
                    .join(" · ")}
            </p>
          </div>
          <Link href={back} className={library.create}>
            <ArrowLeft size={16} />
            {directories[kind]}
          </Link>
        </header>
        {kind === "public" && (
          <nav className={ui.tabs} aria-label="Company views">
            {["Overview", "Financials", "Filings", "Details"].map((name) => (
              <Link key={name} href={viewUrl(name.toLowerCase())}
                aria-current={view === name.toLowerCase() ? "page" : undefined}>
                {name}
              </Link>
            ))}
          </nav>
        )}
        {kind === "public" && view === "overview" ? (
          <Dashboard company={company} viewUrl={viewUrl} />
        ) : (
          <article className={styles.details}>
            {view === "overview" && company.description && <p>{company.description}</p>}
            {filings && <Filings filings={filings} />}
            {visibleGroups.map(([title, ...keys]) => (
              <section key={title}>
                <h2>{title}</h2>
                <dl>
                  {keys.map((key) => (
                    <div key={key}>
                      <dt>{fieldName(key)}</dt>
                      <dd>
                        {key === "website" && company[key] && /^https?:\/\//i.test(company[key]) ? (
                          <a href={company[key]} rel="noreferrer" target="_blank">
                            {company[key]}
                          </a>
                        ) : company[key] && ["status", "status_source", "firm_type"].includes(key) ? (
                          label(company[key])
                        ) : (
                          (company[key] ?? "—")
                        )}
                      </dd>
                    </div>
                  ))}
                </dl>
                {view === "filings" && /^\d{1,10}$/.test(cik) && (
                  <a
                    className={styles.relationship}
                    href={`https://www.sec.gov/edgar/browse/?CIK=${cik}&owner=exclude`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    View all filings on SEC EDGAR ↗
                  </a>
                )}
              </section>
            ))}
            {(view === "overview" || view === "details") && (related.length > 0 || kind === "firms") && (
              <section>
                <h2>
                  {kind === "firms" ? "Portfolio companies" : "Investment firms"} ({related.length})
                </h2>
                {related.map((row) => (
                  <Link
                    className={styles.relationship}
                    prefetch={false}
                    key={row.id}
                    href={`/data/companies/${row.kind}/${encodeURIComponent(row.id)}`}
                  >
                    <strong>{row.name}</strong>
                    <small>
                      {[row.kind !== "firms" && label(row.kind), row.years, row.tentative && "Name-only match"]
                        .filter(Boolean)
                        .join(" · ")}
                    </small>
                  </Link>
                ))}
              </section>
            )}
          </article>
        )}
      </div>
    </main>
  );
}
