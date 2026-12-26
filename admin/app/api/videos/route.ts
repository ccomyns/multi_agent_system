import { GetCommand, paginateScan } from "@aws-sdk/lib-dynamodb";
import { activeVideoJob, configured, db, jobs, table } from "@/lib/video-store";
import type { Video } from "@/app/videos/catalog";

export async function GET() {
  if (!configured) return Response.json({ configured: false, videos: [] });
  const activeId = (await activeVideoJob())?.job_id ?? null;
  const published: Omit<Video, "sources">[] = [];
  for await (const page of paginateScan(
    { client: db },
    { TableName: table, ConsistentRead: true },
  )) {
    for (const item of page.Items ?? []) {
      const { id, title, template, seconds, updatedAt, revision } = item;
      published.push({ id, title, template, seconds, updatedAt, revision });
    }
  }

  // Only a published child replaces its parent. Unrelated films can share a title.
  const superseded = new Set<string>();
  await Promise.all(
    published
      .filter((cut) => cut.revision)
      .map(async (cut) => {
        const { Item } = await db.send(
          new GetCommand({
            TableName: jobs,
            Key: { pk: "JOB#" + cut.id },
            ProjectionExpression: "parent_id, original_title",
            ConsistentRead: true,
          }),
        );
        if (Item?.parent_id) {
          superseded.add(Item.parent_id);
          cut.title = Item.original_title;
        }
      }),
  );
  const videos = published.filter((cut) => !superseded.has(cut.id));
  videos.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return Response.json({ configured: true, activeId, videos });
}
