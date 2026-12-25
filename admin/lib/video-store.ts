import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
  TransactWriteCommand,
} from "@aws-sdk/lib-dynamodb";
import { EC2Client, DescribeInstancesCommand } from "@aws-sdk/client-ec2";
import { awsClientOptions } from "./aws";
import type { Video } from "@/app/videos/catalog";

export const jobs = process.env.JOBS_TABLE_NAME;
export const table = process.env.VIDEOS_TABLE_NAME;
export const bucket = process.env.VIDEOS_BUCKET_NAME;
export const launchTemplate = process.env.VIDEOGRAPHER_LAUNCH_TEMPLATE_ID;
export const configured = Boolean(jobs && table && bucket && launchTemplate);
export const db = DynamoDBDocumentClient.from(
  new DynamoDBClient(awsClientOptions()),
);
export const ec2 = new EC2Client(awsClientOptions());
export const validId = (id: string) =>
  /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id);
export const failure = (error: string, status: number) =>
  Response.json({ error }, { status });

export async function video(id: string) {
  if (!configured || !validId(id)) return;
  const result = await db.send(
    new GetCommand({ TableName: table, Key: { id }, ConsistentRead: true }),
  );
  return result.Item as Video | undefined;
}

export async function videoJob(id: string) {
  if (!configured || !validId(id)) return;
  const { Item } = await db.send(
    new GetCommand({
      TableName: jobs,
      Key: { pk: "JOB#" + id },
      ConsistentRead: true,
    }),
  );
  if (Item?.type_of_job === "videographer") return Item;
}

export async function failJob(id: string, reason: string) {
  const pk = "JOB#" + id;
  await db.send(
    new TransactWriteCommand({
      TransactItems: [
        {
          Update: {
            TableName: jobs,
            Key: { pk },
            UpdateExpression:
              "SET #s=:failed, failure_reason=:reason, finished_at=:now, updated_at=:now",
            ConditionExpression: "type_of_job=:type AND #s IN (:init,:running)",
            ExpressionAttributeNames: { "#s": "status" },
            ExpressionAttributeValues: {
              ":failed": "failed",
              ":reason": reason,
              ":now": new Date().toISOString(),
              ":type": "videographer",
              ":init": "initializing",
              ":running": "running",
            },
          },
        },
        {
          Delete: {
            TableName: jobs,
            Key: { pk: "ACTIVE_JOB" },
            ConditionExpression: "active_job_id=:id",
            ExpressionAttributeValues: { ":id": pk },
          },
        },
      ],
    }),
  );
}

// Recover the shared slot if an instance failed before its worker could report back.
export async function videoStatus(id: string) {
  const job = await videoJob(id);
  if (!job) return;
  let failureReason;
  if (
    job.status === "initializing" &&
    Date.now() - Date.parse(job.created_at) > 300000
  )
    failureReason = "Launch timed out.";
  if (
    job.status === "running" &&
    Date.now() - Date.parse(job.launched_at) > 120000
  ) {
    let state;
    try {
      const result = await ec2.send(
        new DescribeInstancesCommand({
          InstanceIds: [job.orchestrator_instance_id],
        }),
      );
      state = result.Reservations?.[0]?.Instances?.[0]?.State?.Name;
    } catch (error) {
      if (
        !(error instanceof Error) ||
        error.name !== "InvalidInstanceID.NotFound"
      )
        throw error;
      state = "terminated";
    }
    if (state && ["shutting-down", "terminated", "stopped"].includes(state))
      failureReason = "The instance stopped before publishing the video.";
  }
  if (failureReason) {
    await failJob(id, failureReason);
    return videoJob(id);
  }
  return job;
}

export async function activeVideoJob() {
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
  return job && ["initializing", "running"].includes(job.status)
    ? job
    : undefined;
}
