import {
  EC2Client,
  RunInstancesCommand,
  TerminateInstancesCommand,
  DescribeInstancesCommand,
} from "@aws-sdk/client-ec2";
import { TransactWriteCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { TransactionCanceledException } from "@aws-sdk/client-dynamodb";
import { awsClientOptions } from "@/lib/aws";
import { configured, db, failJob, failure, jobs, launchTemplate, metadata, slideJob, validId } from "@/lib/slide-store";
import { isTheme } from "@/app/slides/schema";

const ec2 = new EC2Client(awsClientOptions());

export async function POST(request: Request) {
  if (!configured) return failure("Slide Builder is not configured. Check the server environment.", 503);
  if (
    request.headers.get("content-type")?.split(";")[0] !== "application/json" ||
    request.headers.get("sec-fetch-site") === "cross-site"
  )
    return failure("Invalid launch request.", 400);
  const input = await request.json().catch(() => null);
  if (
    typeof input?.brief !== "string" ||
    !input.brief.trim() ||
    input.brief.length > 16000 ||
    !isTheme(input.design) ||
    JSON.stringify(input.design).length > 1024 ||
    (input.mode !== undefined && input.mode !== "Engineering")
  )
    return failure("Invalid slide request.", 400);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const pk = "JOB#" + id;
  const { name, ink, paper, accent, author, id: themeId } = input.design;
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
                mode: input.mode ?? null,
                design: { name, ink, paper, accent, author, id: themeId },
                type_of_job: "slide_builder",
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
    if (error instanceof TransactionCanceledException)
      return failure("Another job is active. Wait for it to finish.", 409);
    return failure("Could not reserve a slide job.", 502);
  }
  let instance;
  try {
    const Tags = [
      { Key: "JobId", Value: id },
      { Key: "Role", Value: "orchestrator" },
      { Key: "TypeOfJob", Value: "slide_builder" },
      { Key: "Workload", Value: "slide_builder" },
    ];
    const result = await ec2.send(
      new RunInstancesCommand({
        ClientToken: id,
        MinCount: 1,
        MaxCount: 1,
        LaunchTemplate: {
          LaunchTemplateId: launchTemplate,
          Version: process.env.SLIDE_BUILDER_LAUNCH_TEMPLATE_VERSION || "$Default",
        },
        TagSpecifications: [
          { ResourceType: "instance", Tags },
          { ResourceType: "volume", Tags },
        ],
      }),
    );
    instance = result.Instances?.[0]?.InstanceId;
    if (!instance) throw Error("No instance");
    await db.send(
      new UpdateCommand({
        TableName: jobs,
        Key: { pk },
        ConditionExpression: "#s=:init",
        UpdateExpression:
          "SET #s=:running, orchestrator_instance_id=:instance, launched_at=:now, updated_at=:now",
        ExpressionAttributeNames: { "#s": "status" },
        ExpressionAttributeValues: {
          ":running": "running",
          ":init": "initializing",
          ":instance": instance,
          ":now": new Date().toISOString(),
        },
      }),
    );
    return Response.json({ id }, { status: 202 });
  } catch (error) {
    console.error("Slide launch failed", error);
    if (instance)
      await ec2.send(new TerminateInstancesCommand({ InstanceIds: [instance] })).catch(console.error);
    await failJob(id, "EC2 launch failed.");
    return failure("Could not launch Slide Builder.", 502);
  }
}

export async function GET(request: Request) {
  const id = new URL(request.url).searchParams.get("id");
  if (!configured || !id || !validId(id)) return failure("Unknown job.", 404);
  const job = await slideJob(id);
  if (!job) return failure("Slide job unavailable.", 404);
  if (job.status === "initializing" && Date.now() - Date.parse(job.created_at) > 300000) {
    await failJob(id, "Launch timed out.");
    return Response.json({ status: "failed", error: "Launch timed out." });
  }
  if (job.status === "running" && Date.now() - Date.parse(job.launched_at) > 120000) {
    let state;
    try {
      const result = await ec2.send(
        new DescribeInstancesCommand({ InstanceIds: [job.orchestrator_instance_id] }),
      );
      state = result.Reservations?.[0]?.Instances?.[0]?.State?.Name;
    } catch (error) {
      if (!(error instanceof Error) || error.name !== "InvalidInstanceID.NotFound") throw error;
      state = "terminated";
    }
    if (state && ["shutting-down", "terminated", "stopped"].includes(state)) {
      await failJob(id, "Instance stopped before publication.");
      return Response.json({ status: "failed", error: "Instance stopped before publication." });
    }
  }
  const deck = job.status === "completed" ? await metadata(id) : undefined;
  if (job.status === "completed" && !deck) return failure("Deck unavailable.", 503);
  return Response.json({
    status: job.status,
    events: job.slide_events,
    deck: deck && { title: deck.title, count: deck.count },
    phase: job.phase,
    error: job.failure_reason,
    updatedAt: job.updated_at,
  });
}
