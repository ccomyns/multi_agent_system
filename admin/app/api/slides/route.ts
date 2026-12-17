import { paginateScan, GetCommand } from "@aws-sdk/lib-dynamodb";
import { configured, db, table, jobs } from "@/lib/slide-store";
import type { DeckCard } from "@/app/slides/schema";

export const dynamic = "force-dynamic";
export async function GET() {
  if (!configured) return Response.json({ configured: false, decks: [] });
  const decks: DeckCard[] = [];
  for await (const page of paginateScan(
    { client: db },
    {
      TableName: table,
      ProjectionExpression: "id,title,updatedAt,#n",
      ExpressionAttributeNames: { "#n": "count" },
    },
  )) {
    for (const item of page.Items ?? [])
      decks.push({ id: item.id, title: item.title, updatedAt: item.updatedAt, count: item.count });
  }
  const lock = (
    await db.send(new GetCommand({ TableName: jobs, Key: { pk: "ACTIVE_JOB" }, ConsistentRead: true }))
  ).Item;
  const ref = lock?.active_job_id;
  const active = ref && (await db.send(new GetCommand({ TableName: jobs, Key: { pk: ref } }))).Item;
  const activeId = active?.type_of_job === "slide_builder" ? active.job_id : null;
  return Response.json({
    configured: true,
    activeId,
    decks: decks.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
  });
}
