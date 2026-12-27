import {
  CostExplorerClient,
  GetCostAndUsageCommand,
} from "@aws-sdk/client-cost-explorer";
import {
  CloudWatchClient,
  paginateListMetrics,
  GetMetricStatisticsCommand,
} from "@aws-sdk/client-cloudwatch";
import { EC2Client, paginateDescribeVolumes } from "@aws-sdk/client-ec2";
import { RDSClient, paginateDescribeDBInstances } from "@aws-sdk/client-rds";
import { awsClientOptions } from "@/lib/aws";
import {
  billingWindow,
  report,
  type Charge,
  type Inventory,
  type ResourceReport,
} from "@/lib/resource-report";

const options = awsClientOptions();
const region = options.region || "us-east-1";
const regional = { ...options, region };
const ce = new CostExplorerClient({ ...options, region: "us-east-1" });
const cw = new CloudWatchClient(regional);
const ec2 = new EC2Client(regional);
const rds = new RDSClient(regional);

async function billing(now: Date) {
  const { start, end } = billingWindow(now);
  const lines: Charge[] = [];
  let token: string | undefined;
  do {
    const data = await ce.send(
      new GetCostAndUsageCommand({
        TimePeriod: { Start: start, End: end },
        Granularity: "MONTHLY",
        Metrics: ["UnblendedCost", "UsageQuantity"],
        GroupBy: ["SERVICE", "USAGE_TYPE"].map((Key) => ({
          Type: "DIMENSION" as const,
          Key,
        })),
        NextPageToken: token,
      }),
    );
    for (const period of data.ResultsByTime ?? [])
      for (const group of period.Groups ?? []) {
        const [service, usage] = group.Keys ?? [];
        lines.push({
          service,
          usage,
          cost: Number(group.Metrics?.UnblendedCost?.Amount ?? 0),
          quantity: Number(group.Metrics?.UsageQuantity?.Amount ?? 0),
        });
      }
    token = data.NextPageToken;
  } while (token);
  return lines;
}
function inventory(items: Inventory["items"]) {
  return {
    items: items.sort((a, b) => b.size - a.size),
    total: items.reduce((n, i) => n + i.size, 0),
  };
}
async function buckets(now: Date) {
  const items: Inventory["items"] = [];
  for await (const page of paginateListMetrics(
    { client: cw },
    { Namespace: "AWS/S3", MetricName: "BucketSizeBytes" },
  )) {
    const metrics = page.Metrics ?? [];
    for (let i = 0; i < metrics.length; i += 10) {
      await Promise.all(
        metrics.slice(i, i + 10).map(async (metric) => {
          const name = metric.Dimensions?.find(
            (d) => d.Name === "BucketName",
          )?.Value;
          const type = metric.Dimensions?.find(
            (d) => d.Name === "StorageType",
          )?.Value;
          if (!name || !type || type === "AllStorageTypes") return;
          const result = await cw.send(
            new GetMetricStatisticsCommand({
              Namespace: "AWS/S3",
              MetricName: "BucketSizeBytes",
              Dimensions: metric.Dimensions,
              StartTime: new Date(now.getTime() - 4 * 86400000),
              EndTime: now,
              Period: 86400,
              Statistics: ["Average"],
            }),
          );
          const point = result.Datapoints?.sort(
            (a, b) => Number(b.Timestamp) - Number(a.Timestamp),
          )[0];
          if (point?.Average !== undefined)
            items.push({
              name,
              detail:
                type + " · " + point.Timestamp?.toISOString().slice(0, 10),
              size: point.Average / 2 ** 30,
            });
        }),
      );
    }
  }
  if (!items.length) throw Error("Missing S3 metrics");
  return inventory(items);
}
async function volumes() {
  const items: Inventory["items"] = [];
  for await (const page of paginateDescribeVolumes({ client: ec2 }, {}))
    for (const v of page.Volumes ?? [])
      items.push({
        name: v.VolumeId!,
        detail: [v.VolumeType, v.State, v.AvailabilityZone].join(" · "),
        size: v.Size!,
      });
  return inventory(items);
}
async function databases() {
  const items: Inventory["items"] = [];
  for await (const page of paginateDescribeDBInstances({ client: rds }, {}))
    for (const db of page.DBInstances ?? []) {
      if (db.Engine?.startsWith("aurora")) continue;
      items.push({
        name: db.DBInstanceIdentifier!,
        detail: [db.Engine, db.DBInstanceClass, db.StorageType].join(" · "),
        size: db.AllocatedStorage!,
      });
    }
  return inventory(items);
}

async function load(now: Date) {
  const warnings: string[] = [];
  async function read<T>(name: string, fn: () => Promise<T>) {
    try {
      return await fn();
    } catch (error) {
      console.warn(
        "Resource Management",
        name,
        error instanceof Error ? error.name : "unavailable",
      );
      warnings.push(
        name + " unavailable. Check AWS permissions and service availability.",
      );
    }
  }
  const [charges, s3, ebs, rdsInventory] = await Promise.all([
    read("Cost Explorer", () => billing(now)),
    read("S3 metrics", () => buckets(now)),
    read("EBS inventory", volumes),
    read("RDS inventory", databases),
  ]);
  return report(
    now,
    region,
    charges ?? null,
    { s3, ebs, rds: rdsInventory },
    warnings,
  );
}

// Share in-flight requests and limit paid Cost Explorer queries per server process.
let cache:
  | { day: string; expires: number; value: Promise<ResourceReport> }
  | undefined;
export async function GET() {
  const now = new Date();
  const day = now.toISOString().slice(0, 10);
  if (!cache || cache.day !== day || cache.expires <= now.getTime()) {
    const entry = {
      day,
      expires: now.getTime() + 6 * 3600000,
      value: load(now),
    };
    cache = entry;
    entry.value.then(
      (data) => {
        if (data.warnings.length) entry.expires = now.getTime() + 300000;
      },
      () => {
        entry.expires = 0;
      },
    );
  }
  return Response.json(await cache.value, {
    headers: { "Cache-Control": "private, no-store" },
  });
}
