export type Charge = {
  service: string;
  usage: string;
  cost: number;
  quantity: number;
};
export type Inventory = {
  total: number;
  items: { name: string; detail: string; size: number }[];
};
export type Storage = "s3" | "ebs" | "rds";
const labels = {
  s3: "S3 storage",
  secrets: "Secrets Manager",
  snapshots: "EBS snapshots",
  ec2: "EC2 compute",
  rds: "RDS storage",
  database: "RDS compute",
  ipv4: "Public IPv4 addresses",
  requests: "S3 requests",
  transfer: "Data transfer",
  other: "Other",
};
type Kind = keyof typeof labels;

function category({ service: s, usage: u }: Charge): Kind {
  if (s === "Tax") return "other";
  if (s === "AWS Secrets Manager") return "secrets";
  if (/DataTransfer|AWS-(In|Out)-Bytes/.test(u)) return "transfer";
  if (s === "Amazon Simple Storage Service") {
    if (/TimedStorage|Storage-ByteHrs/.test(u)) return "s3";
    if (/Requests/.test(u)) return "requests";
  }
  if (s === "EC2 - Other" || s === "Amazon Elastic Compute Cloud - Compute") {
    if (/EBS:Snapshot/.test(u)) return "snapshots";
    if (/EBS:Volume/.test(u)) return "other";
    if (
      /BoxUsage:|SpotUsage:|DedicatedUsage:|HostBoxUsage:|CPUCredits:/.test(u)
    )
      return "ec2";
  }
  if (s === "Amazon Relational Database Service") {
    if (/Storage/i.test(u)) return "rds";
    if (/InstanceUsage:|Multi-AZUsage:|ServerlessV2Usage/.test(u))
      return "database";
  }
  if (/PublicIPv4:/.test(u)) return "ipv4";
  return "other";
}

export function billingWindow(now: Date) {
  const today = now.getUTCDate();
  const days = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0),
  ).getUTCDate();
  const end = now.toISOString().slice(0, 10);
  const start = end.slice(0, 8) + "01";
  return {
    start,
    end: today === 1 ? end.slice(0, 8) + "02" : end,
    days,
    elapsed: today - 1,
  };
}

export function report(
  now: Date,
  region: string,
  charges: Charge[] | null,
  storage: Partial<Record<Storage, Inventory>>,
  warnings: string[],
) {
  const period = billingWindow(now);
  const total = charges?.reduce((sum, c) => sum + c.cost, 0) ?? null;
  const rows = (Object.keys(labels) as Kind[]).flatMap((key) => {
    const lines = (charges ?? [])
      .filter((c) => category(c) === key && (c.cost || c.quantity))
      .sort((a, b) => b.cost - a.cost);
    const fixed = [
      "s3",
      "secrets",
      "other",
      "ec2",
      "rds",
      "database",
      "snapshots",
    ].includes(key);
    if (!fixed && !lines.length) return [];
    const inventory =
      key === "other"
        ? storage.ebs
        : key === "s3" || key === "rds"
          ? storage[key]
          : undefined;
    const unit =
      key === "secrets"
        ? "secret-months"
        : key === "ec2" || key === "database"
          ? "instance hrs"
          : key === "ipv4"
            ? "address hrs"
            : key === "requests"
              ? "requests"
              : key === "snapshots"
                ? "GB-months"
                : key === "transfer"
                  ? "GB"
                  : null;
    const measured = lines.filter(
      (c) =>
        (key !== "secrets" || c.usage.endsWith("SecretsManager-Secrets")) &&
        !/(CPUCredits|ServerlessV2Usage)/.test(c.usage) &&
        (key !== "snapshots" || c.usage.endsWith("SnapshotUsage")),
    );
    const quantity = measured.reduce((sum, c) => sum + c.quantity, 0);
    const cost = charges ? lines.reduce((sum, c) => sum + c.cost, 0) : null;
    return [
      {
        key,
        label: labels[key],
        cost,
        inventory,
        lines,
        amount:
          key === "other"
            ? null
            : inventory
              ? inventory.total
              : charges && unit
                ? quantity
                : null,
        unit: ["s3", "rds"].includes(key) ? "GiB" : unit,
        projected:
          cost !== null && period.elapsed
            ? (cost * period.days) / period.elapsed
            : null,
      },
    ];
  });
  rows.sort(
    (a, b) =>
      Number(a.key === "other") - Number(b.key === "other") ||
      (b.cost ?? 0) - (a.cost ?? 0),
  );
  return {
    region,
    asOf: now.toISOString(),
    period,
    total,
    projected:
      total !== null && period.elapsed
        ? (total * period.days) / period.elapsed
        : null,
    rows,
    warnings,
  };
}
export type ResourceReport = ReturnType<typeof report>;
