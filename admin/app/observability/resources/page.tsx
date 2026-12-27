"use client";

import {
  Archive,
  ChevronDown,
  Cloud,
  Cpu,
  Database,
  Globe,
  KeyRound,
  Layers,
  Network,
  Server,
  Waypoints,
} from "lucide-react";
import { useEffect, useState } from "react";
import type { ResourceReport } from "@/lib/resource-report";
import s from "./resources.module.css";

const icons = {
  s3: Cloud,
  secrets: KeyRound,
  snapshots: Archive,
  ec2: Cpu,
  rds: Database,
  database: Server,
  ipv4: Globe,
  requests: Waypoints,
  transfer: Network,
  other: Layers,
};
const currency = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});
const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const money = (value: number | null) =>
  value === null
    ? "—"
    : value > 0 && value < 0.005
      ? "< $0.01"
      : currency.format(value);
const amount = (value: number) =>
  value > 0 && value < 0.005 ? "< 0.01" : number.format(value);
type Row = ResourceReport["rows"][number];

function Resource({
  row,
  region,
  total,
}: {
  row: Row;
  region: string;
  total: number | null;
}) {
  const Icon = icons[row.key];
  const share =
    total && total > 0 && row.cost !== null ? (row.cost / total) * 100 : 0;
  return (
    <details className={s.row}>
      <summary className={s.grid}>
        <span className={s.name}>
          <span className={s.icon}>
            <Icon size={19} />
          </span>
          {row.label}
        </span>
        <span className={s.usage}>
          {row.amount !== null ? (
            <>
              {amount(row.amount)} <span>{row.unit}</span>
            </>
          ) : row.unit ? (
            "Unavailable"
          ) : row.key === "other" && row.cost !== null ? (
            row.lines.length + " line items"
          ) : (
            "—"
          )}
        </span>
        <span className={s.cost}>
          <span className={s.bar} aria-hidden>
            <i style={{ width: Math.min(100, Math.max(0, share)) + "%" }} />
          </span>
          {money(row.cost)}
        </span>
        <ChevronDown className={s.chevron} size={17} />
      </summary>
      <div className={s.detail}>
        {row.inventory && (
          <>
            <h3>
              {row.key === "s3"
                ? "Daily bucket sizes"
                : row.key === "other"
                  ? `EBS volumes · ${amount(row.inventory.total)} GiB provisioned`
                  : "Allocated database storage · excludes Aurora"}{" "}
              · {region}
            </h3>
            {row.inventory.items.map((item) => (
              <div className={s.line} key={item.name + item.detail}>
                <div>
                  {item.name}
                  <small>{item.detail}</small>
                </div>
                <strong>{amount(item.size)} GiB</strong>
              </div>
            ))}
            {!row.inventory.items.length && (
              <p>
                No resources at the last check. Charges can include resources
                deleted earlier this month.
              </p>
            )}
          </>
        )}
        <h3>Billing details · All regions</h3>
        {row.key === "secrets" && (
          <p>
            Secret-months measure stored secrets prorated over time. API
            requests are billed separately and included in this total.
          </p>
        )}
        {row.key === "snapshots" && (
          <p>
            GB-months measure storage over time. A 100 GB snapshot stored for
            half the month contributes 50 GB-months.
          </p>
        )}
        {row.key === "ec2" && (
          <p>
            Hours are summed across instances. Cost also includes any CPU credit
            charges.
          </p>
        )}
        {row.key === "transfer" && (
          <p>
            Includes inbound, outbound and regional usage, including free
            transfer.
          </p>
        )}
        {row.lines.map((line) => (
          <div className={s.line} key={line.service + "|" + line.usage}>
            <div>
              {line.service === "Tax"
                ? "Tax"
                : row.key === "other" && line.usage.includes("EBS:Volume")
                  ? "EBS volumes"
                  : line.usage || "Account charge"}
              <small>
                {line.service === "Tax" ||
                (row.key === "other" && line.usage.includes("EBS:Volume"))
                  ? line.usage
                  : line.service}
                {row.key === "secrets" &&
                  line.usage.includes("APIRequest") &&
                  ` · ${amount(line.quantity)} requests`}
              </small>
            </div>
            <strong>{money(line.cost)}</strong>
          </div>
        ))}
        {!row.lines.length && (
          <p>
            {row.cost === null
              ? "Billing data unavailable."
              : "No charges reported for this period."}
          </p>
        )}
        <div className={s.line}>
          <b>Estimated month-end cost</b>
          <b>{money(row.projected)}</b>
        </div>
      </div>
    </details>
  );
}

export default function Resources() {
  const [data, setData] = useState<ResourceReport>();
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/observability/resources", {
      signal: controller.signal,
      cache: "no-store",
    })
      .then((res) => {
        if (!res.ok) throw Error();
        return res.json();
      })
      .then(setData)
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      });
    return () => controller.abort();
  }, []);
  const period = data?.period;
  const month =
    period &&
    new Date(period.start).toLocaleDateString("en-US", {
      month: "long",
      timeZone: "UTC",
    });
  return (
    <main className={`app-shell ${s.page}`}>
      <div className={s.content}>
        <header>
          <h1>Resource Management</h1>
          {data && (
            <span>
              AWS ·{" "}
              {new Date(data.asOf).toLocaleDateString("en-US", {
                month: "long",
                year: "numeric",
                timeZone: "UTC",
              })}
            </span>
          )}
        </header>
        {error ? (
          <p role="alert">Couldn’t load AWS usage. Reload the page to retry.</p>
        ) : !data || !period ? (
          <p role="status">Loading AWS usage and costs…</p>
        ) : (
          <>
            <section className={s.overview} aria-label="AWS cost summary">
              <div>
                <span>Month to date</span>
                <strong>{money(data.total)}</strong>
                <small>
                  {period.elapsed
                    ? `Through ${month} ${period.elapsed} UTC`
                    : "First day · partial charges"}
                </small>
              </div>
              <div>
                <span>Estimated monthly bill</span>
                <strong>{money(data.projected)}</strong>
                <small>
                  {period.elapsed
                    ? "Based on average daily spend"
                    : "Available after the first day"}
                </small>
              </div>
              <div>
                <span>Average per day</span>
                <strong>
                  {money(
                    data.total !== null && period.elapsed
                      ? data.total / period.elapsed
                      : null,
                  )}
                </strong>
                <small>
                  {period.elapsed} of {period.days} days elapsed
                </small>
              </div>
            </section>
            {data.warnings.map((message) => (
              <p key={message} className={s.warning} role="alert">
                {message}
              </p>
            ))}
            <h2>Resource breakdown</h2>
            <p>
              Storage inventory in {data.region} · Billed usage and costs across
              all regions
            </p>
            <section className={s.table}>
              <div className={`${s.grid} ${s.head}`}>
                <span>Resource</span>
                <span>Usage</span>
                <span>Cost to date</span>
              </div>
              {data.rows.map((row) => (
                <Resource
                  key={row.key}
                  row={row}
                  region={data.region}
                  total={data.total}
                />
              ))}
            </section>
            <footer>
              Checked {new Date(data.asOf).toLocaleString("en-US")} · Cached for
              up to 6 hours. AWS Cost Explorer reports unblended costs and can
              lag by a day or more. The estimate assumes spending continues at
              the same daily rate.
            </footer>
          </>
        )}
      </div>
    </main>
  );
}
