import { GetCommand, paginateScan } from "@aws-sdk/lib-dynamodb";
import { configured, db, jobs, table, videoStatus } from "@/lib/video-store";

export async function GET() {
  if (!configured) return Response.json({ configured: false, videos: [] });
  const lock = await db.send(
    new GetCommand({
      TableName: jobs,
      Key: { pk: "ACTIVE_JOB" },
      ConsistentRead: true,
    }),
  );
  const ref = lock.Item?.active_job_id;
  const job = ref?.startsWith("JOB#")
    ? await videoStatus(ref.slice(4))
    : undefined;
  const activeId =
    job && ["initializing", "running"].includes(job.status) ? job.job_id : null;
  const videos = [];
  for await (const page of paginateScan(
    { client: db },
    { TableName: table, ConsistentRead: true },
  )) {
    for (const item of page.Items ?? []) {
      const { id, title, template, seconds, updatedAt } = item;
      videos.push({ id, title, template, seconds, updatedAt });
    }
  }
  videos.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return Response.json({ configured: true, activeId, videos });
}
