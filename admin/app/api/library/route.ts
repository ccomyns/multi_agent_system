import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, paginateScan } from "@aws-sdk/lib-dynamodb";
import { awsClientOptions } from "@/lib/aws";
import { addPublication, type Website } from "@/lib/website-library";

export const dynamic = "force-dynamic";

export async function GET() {
  const TableName = process.env.JOBS_TABLE_NAME;
  if (!TableName) return Response.json({ error: "Jobs table is not configured." }, { status: 503 });
  const client = DynamoDBDocumentClient.from(new DynamoDBClient(awsClientOptions()));
  try {
    const sites = new Map<string, Website>();
    const pages = paginateScan({ client }, {
      TableName,
      FilterExpression: "type_of_job = :software AND #status = :done AND attribute_exists(published_website)",
      ProjectionExpression: "job_id, type_of_job, #status, published_website",
      ExpressionAttributeNames: { "#status": "status" },
      ExpressionAttributeValues: { ":software": "software_builder", ":done": "completed" },
    });
    for await (const page of pages) {
      for (const item of page.Items ?? []) addPublication(sites, item);
    }
    const websites = [...sites.values()].sort((a, b) =>
      Date.parse(b.updatedAt) - Date.parse(a.updatedAt) || a.title.localeCompare(b.title));
    return Response.json({ websites }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Website library read failed", error);
    return Response.json({ error: "Could not load websites." }, { status: 502 });
  } finally {
    client.destroy();
  }
}
