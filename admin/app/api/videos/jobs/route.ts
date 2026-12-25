import { videoLaunch } from "@/lib/video-launch";
import {
  RunInstancesCommand,
  TerminateInstancesCommand,
} from "@aws-sdk/client-ec2";
import { TransactionCanceledException } from "@aws-sdk/client-dynamodb";
import { TransactWriteCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { durations, templateFor } from "@/app/videos/catalog";
import {
  configured,
  db,
  ec2,
  failJob,
  failure,
  jobs,
  launchTemplate,
  video,
  videoStatus,
} from "@/lib/video-store";

export async function POST(request: Request) {
  if (!configured) return failure("Videographer is not configured.", 503);
  if (
    request.headers.get("content-type")?.split(";")[0] !== "application/json" ||
    request.headers.get("sec-fetch-site") === "cross-site"
  )
    return failure("Invalid launch request.", 400);
  const input = await request.json().catch(() => null);
  const template = templateFor(input?.template);
  if (
    !template ||
    typeof input?.brief !== "string" ||
    !input.brief.trim() ||
    input.brief.length > 16000 ||
    typeof input.narration !== "boolean" ||
    !durations.includes(input.seconds)
  )
    return failure("Check the prompt, template and video length.", 400);

  const id = crypto.randomUUID();
  const pk = "JOB#" + id;
  const now = new Date().toISOString();
  try {
    await db.send(
      new TransactWriteCommand({
        ClientRequestToken: id,
        TransactItems: [
          {
            Put: {
              TableName: jobs,
              Item: { pk: "ACTIVE_JOB", active_job_id: pk, updated_at: now },
              ConditionExpression: "attribute_not_exists(pk)",
            },
          },
          {
            Put: {
              TableName: jobs,
              Item: {
                pk,
                job_id: id,
                original_task: input.brief.trim(),
                template: template.id,
                seconds: input.seconds,
                narration: input.narration,
                type_of_job: "videographer",
                status: "initializing",
                created_at: now,
                updated_at: now,
              },
              ConditionExpression: "attribute_not_exists(pk)",
            },
          },
        ],
      }),
    );
  } catch (error) {
    if (
      error instanceof TransactionCanceledException &&
      error.CancellationReasons?.[0]?.Code === "ConditionalCheckFailed"
    )
      return failure(
        "Another agent is running. Wait for it to finish before starting a video.",
        409,
      );
    return failure("Could not reserve the video job.", 502);
  }
  let instance;
  try {
    const result = await ec2.send(
      new RunInstancesCommand(videoLaunch(id, launchTemplate)),
    );
    instance = result.Instances?.[0]?.InstanceId;
    if (!instance) throw Error("Missing instance");
    await db.send(
      new UpdateCommand({
        TableName: jobs,
        Key: { pk },
        ConditionExpression: "#s=:init",
        UpdateExpression:
          "SET #s=:running, orchestrator_instance_id=:vm, launched_at=:now, updated_at=:now",
        ExpressionAttributeNames: { "#s": "status" },
        ExpressionAttributeValues: {
          ":init": "initializing",
          ":running": "running",
          ":vm": instance,
          ":now": new Date().toISOString(),
        },
      }),
    );
    return Response.json({ id }, { status: 202 });
  } catch (error) {
    console.error(
      "Videographer launch failed",
      error instanceof Error && error.name,
    );
    if (instance)
      await ec2
        .send(new TerminateInstancesCommand({ InstanceIds: [instance] }))
        .catch(console.error);
    await failJob(id, "EC2 launch failed.");
    return failure("Could not launch Videographer.", 502);
  }
}

export async function GET(request: Request) {
  const id = new URL(request.url).searchParams.get("id") || "";
  const job = await videoStatus(id);
  if (!job) return failure("Video job unavailable.", 404);
  const item = job.status === "completed" ? await video(id) : undefined;
  if (job.status === "completed" && !item)
    return failure("Video unavailable.", 503);
  return Response.json({
    status: job.status,
    events: job.video_events,
    error: job.failure_reason,
    video: item && { title: item.title, seconds: item.seconds },
  });
}
