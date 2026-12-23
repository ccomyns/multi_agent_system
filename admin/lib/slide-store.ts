import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { awsClientOptions } from "./aws";
import { isTheme, validPresentation, type PublishedDeck } from "@/app/slides/schema";

export const jobs = process.env.JOBS_TABLE_NAME;
export const table = process.env.SLIDE_DECKS_TABLE_NAME;
export const bucket = process.env.SLIDE_DECKS_BUCKET_NAME;
export const launchTemplate = process.env.SLIDE_BUILDER_LAUNCH_TEMPLATE_ID;
export const configured = Boolean(table && bucket && jobs && launchTemplate);
export const db = DynamoDBDocumentClient.from(new DynamoDBClient(awsClientOptions()));
export const s3 = new S3Client(awsClientOptions());
export const validId = (id: string) => /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id);
export const failure = (error: string, status = 500) => Response.json({ error }, { status });

export async function slideJob(id: string) {
  if (!configured || !validId(id)) return;
  const { Item } = await db.send(new GetCommand({
    TableName: jobs, Key: { pk: "JOB#" + id }, ConsistentRead: true,
  }));
  if (Item?.type_of_job === "slide_builder") return Item;
}

export async function metadata(id: string) {
  if (!validId(id) || !configured) return;
  return (await db.send(new GetCommand({ TableName: table, Key: { id }, ConsistentRead: true }))).Item;
}

export async function loadDeck(id: string) {
  const item = await metadata(id);
  if (!item) return;
  const result = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: item.deckKey }));
  const deck = JSON.parse(await result.Body!.transformToString());
  if (deck.id !== id || deck.schemaVersion !== 1 || !isTheme(deck.design) || !validPresentation(deck)) {
    throw Error("Invalid published deck");
  }
  return { deck: deck as PublishedDeck, item };
}

export async function failJob(id: string, message: string) {
  const now = new Date().toISOString();
  await db.send(
    new TransactWriteCommand({
      TransactItems: [
        {
          Update: {
            TableName: jobs,
            Key: { pk: "JOB#" + id },
            UpdateExpression:
              "SET #s=:failed, failure_reason=:reason, updated_at=:now, finished_at=:now",
            ConditionExpression: "type_of_job=:type AND #s IN (:init,:running)",
            ExpressionAttributeNames: { "#s": "status" },
            ExpressionAttributeValues: {
              ":type": "slide_builder",
              ":failed": "failed",
              ":reason": message,
              ":init": "initializing",
              ":running": "running",
              ":now": now,
            },
          },
        },
        {
          Delete: {
            TableName: jobs,
            Key: { pk: "ACTIVE_JOB" },
            ConditionExpression: "active_job_id=:key",
            ExpressionAttributeValues: { ":key": "JOB#" + id },
          },
        },
      ],
    }),
  );
}
