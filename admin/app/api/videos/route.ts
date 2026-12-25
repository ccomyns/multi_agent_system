import { paginateScan } from "@aws-sdk/lib-dynamodb";
import { activeVideoJob, configured, db, table } from "@/lib/video-store";

export async function GET() {
  if (!configured) return Response.json({ configured: false, videos: [] });
  const activeId = (await activeVideoJob())?.job_id ?? null;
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
