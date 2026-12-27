import Link from "next/link";
import { ArrowUpRight, Building2, ChartColumn, CircleDollarSign, Users, Newspaper } from "lucide-react";
import { StockPreview } from "./stock-preview";
import ui from "./dashboard.module.css";

function numeric(value: string | null) {
  return value?.trim() && Number.isFinite(Number(value)) ? Number(value) : null;
}

function amount(value: number | null, currency: string | null) {
  if (value === null) return "—";
  return value.toLocaleString("en-US", {
    notation: "compact",
    maximumFractionDigits: 2,
    ...(currency && /^[A-Z]{3}$/.test(currency) ? { style: "currency", currency } : {}),
  });
}

function date(value: string | null) {
  return value ? new Date(value).toLocaleDateString("en-US", {
    month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
  }) : null;
}

export function Dashboard({ company: c, viewUrl }: {
  company: Record<string, string | null>;
  viewUrl: (view: string) => { pathname: string; query: Record<string, string> };
}) {
  const period = date(c.financials_period_end);
  const employeesDate = date(c.employees_as_of);
  const currency = c.financials_currency;
  const earnings = [
    { label: "Revenue", value: numeric(c.revenue), Icon: ChartColumn },
    { label: "Net Income", value: numeric(c.net_income), Icon: CircleDollarSign },
  ];
  const scale = Math.max(...earnings.map(({ value }) => Math.abs(value ?? 0)));
  const negative = earnings.some(({ value }) => value !== null && value < 0);
  const metrics = [
    { label: "Market Cap", value: amount(numeric(c.market_cap_usd), "USD"), note: "USD", Icon: Building2 },
    ...earnings.map(({ label, value, Icon }) => ({
      label, value: amount(value, currency), note: period ? `Period ended ${period}` : currency, Icon,
    })),
    { label: "Employees", value: numeric(c.employees)?.toLocaleString("en-US") ?? "—",
      note: employeesDate ? `As of ${employeesDate}` : null, Icon: Users },
  ];
  const snapshot = [
    ["Founded", c.founded_year],
    ["Headquarters", [c.hq_city, c.hq_region, c.hq_country].filter(Boolean).join(", ")],
    ["Exchange", c.primary_exchange],
    ["Sector", c.sector],
    ["Industry", c.industry],
    ["Website", c.website],
  ];
  return (
    <article className={ui.dashboard}>
      <div className={ui.metrics}>
        {metrics.map(({ label, value, note, Icon }) => (
          <Link key={label} href={viewUrl(label === "Employees" ? "details" : "financials")} className={ui.card}>
            <h2>{label}<Icon size={17} /></h2>
            <strong>{value}</strong>
            <small>{value === "—" ? "Not available" : note}</small>
          </Link>
        ))}
      </div>
      <section className={ui.card}>
        <h2>Stock Performance <span className={ui.badge}>Sample data</span></h2>
        <StockPreview />
      </section>
      <section className={ui.card}>
        <h2>Company Snapshot <Link href={viewUrl("details")}>Details <ArrowUpRight size={15} /></Link></h2>
        <dl>
          {snapshot.map(([key, value]) => (
            <div key={key}>
              <dt>{key}</dt>
              <dd>{key === "Website" && value && /^https?:\/\//i.test(value)
                ? <a href={value} target="_blank" rel="noreferrer">{value.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "")}</a>
                : value || "—"}</dd>
            </div>
          ))}
        </dl>
      </section>
      <section className={ui.card}>
        <h2>Business Description</h2>
        {c.description ? (
          <details className={ui.description}>
            <summary><span>{c.description}</span></summary>
          </details>
        ) : <p>No description available.</p>}
      </section>
      <section className={ui.card}>
        <h2>Recent SEC Filings</h2>
        <dl>
          <div><dt>Latest filing</dt><dd>{date(c.latest_filing_date) ?? "—"}</dd></div>
          <div><dt>Annual report {c.latest_annual_form}</dt><dd>{date(c.latest_annual_filing_date) ?? "—"}</dd></div>
          <div><dt>Reporting status</dt><dd>{c.sec_reporting_status || "—"}</dd></div>
        </dl>
        <Link className={ui.more} href={viewUrl("filings")}>View filings <ArrowUpRight size={15} /></Link>
      </section>
      <section className={ui.card}>
        <h2>Revenue &amp; Earnings <Link href={viewUrl("financials")}>Financials <ArrowUpRight size={15} /></Link></h2>
        <small>{[period && `Period ended ${period}`, currency].filter(Boolean).join(" · ")}</small>
        {earnings.map(({ label, value }) => (
          <div className={ui.earning} key={label}>
            <div>{label}<b>{amount(value, currency)}</b></div>
            <div className={ui.track} aria-hidden="true">
              <span style={{
                width: `${scale && value ? Math.abs(value) / scale * (negative ? 50 : 100) : 0}%`,
                left: negative ? "50%" : "0",
                ...(value !== null && value < 0 && { transform: "translateX(-100%)", background: "var(--red)" }),
              }} />
            </div>
          </div>
        ))}
      </section>
      <section className={ui.card}>
        <h2>Latest News</h2>
        <div className={ui.empty}><Newspaper size={28} strokeWidth={1.5} />News feed not connected yet.</div>
      </section>
    </article>
  );
}
