import { test } from "node:test";
import assert from "node:assert/strict";
import { report, billingWindow } from "../lib/resource-report.ts";

const now = new Date("2026-12-27T03:00Z");
const charge = (service, usage, cost, quantity) => ({
  service,
  usage,
  cost,
  quantity,
});

test("UTC windows exclude the partial day and don't extrapolate day one", () => {
  assert.deepEqual(billingWindow(new Date("2024-02-29T08:00Z")), {
    start: "2024-02-01",
    end: "2024-02-29",
    days: 29,
    elapsed: 28,
  });
  const first = report(new Date("2027-01-01T01:00Z"), "us-east-1", [], {}, []);
  assert.equal(first.projected, null);
});
test("all costs reconcile and storage, snapshots and compute use distinct measures", () => {
  const data = report(
    now,
    "us-east-1",
    [
      charge("EC2 - Other", "EBS:VolumeUsage.gp3", 1, 9),
      charge("EC2 - Other", "EBS:SnapshotUsage", 5, 100),
      charge(
        "Amazon Elastic Compute Cloud - Compute",
        "BoxUsage:t3.large",
        2,
        24,
      ),
      charge("EC2 - Other", "CPUCredits:t3", 1, 2),
      charge("Amazon Relational Database Service", "RDS:GP3-Storage", 2, 10),
      charge(
        "Amazon Relational Database Service",
        "InstanceUsage:db.t4g.micro",
        12,
        700,
      ),
      charge("Amazon Simple Storage Service", "TimedStorage-ByteHrs", 3, 120),
      charge("Tax", "BoxUsage:t3.large", 1, 0),
      charge("Other", "Discount", -1, 0),
    ],
    {
      ebs: { total: 0, items: [] },
      s3: { total: 280, items: [] },
      rds: { total: 40, items: [] },
    },
    [],
  );
  const rows = Object.fromEntries(data.rows.map((r) => [r.key, r]));
  assert.equal(data.total, 26);
  assert.equal(data.projected, 31);
  assert.equal(
    data.rows.reduce((n, r) => n + r.cost, 0),
    26,
  );
  assert.equal(rows.ec2.amount, 24);
  assert.equal(rows.ec2.cost, 3);
  assert.equal(rows.database.amount, 700);
  assert.equal(rows.rds.amount, 40);
  assert.equal(rows.other.inventory.total, 0);
  assert.equal(rows.other.cost, 1);
  assert.equal(rows.other.lines.length, 3);
  assert.equal(rows.other.amount, null);
  assert.ok(!rows.ebs && !rows.tax);
  assert.equal(rows.snapshots.amount, 100);
  assert.equal(rows.s3.amount, 280);
});
test("unavailable billing leaves inventory visible without fake zero costs", () => {
  const result = report(
    now,
    "us-east-1",
    null,
    { rds: { total: 20, items: [] } },
    ["Unavailable"],
  );
  assert.equal(result.total, null);
  assert.equal(result.projected, null);
  assert.ok(result.rows.every((row) => row.cost === null));
  assert.equal(result.rows.find((row) => row.key === "rds").amount, 20);
});

test("sorts by descending cost, keeps Other last and separates Secrets Manager usage units", () => {
  const { rows, total } = report(
    now,
    "us-east-1",
    [
      charge("Tax", "EBS:VolumeUsage.gp3", 10, 0),
      charge("EC2 - Other", "EBS:VolumeUsage.gp3", 3, 4),
      charge("AWS Secrets Manager", "USE1-AWSSecretsManager-Secrets", 2, 5),
      charge(
        "AWS Secrets Manager",
        "USE1-AWSSecretsManagerAPIRequest",
        1,
        200000,
      ),
      charge("Amazon Simple Storage Service", "TimedStorage-ByteHrs", 4, 100),
    ],
    {},
    [],
  );
  assert.equal(total, 20);
  assert.deepEqual(
    rows.slice(0, 2).map((r) => r.key),
    ["s3", "secrets"],
  );
  assert.equal(rows[1].cost, 3);
  assert.equal(rows[1].amount, 5);
  assert.equal(rows.at(-1).label, "Other");
  assert.equal(rows.at(-1).cost, 13);
});
