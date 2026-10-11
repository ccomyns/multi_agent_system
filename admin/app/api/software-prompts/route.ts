import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { NextResponse } from "next/server";

import { awsClientOptions } from "@/lib/aws";
import { DEFAULT_SOFTWARE_PROMPTS, systemPromptError } from "@/lib/software-prompts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const KEY = { pk: "SETTINGS#software-prompts" };
const json = (body: unknown, status = 200) => NextResponse.json(body, {
  status, headers: { "Cache-Control": "no-store" },
});

export async function GET() {
  const TableName = process.env.JOBS_TABLE_NAME;
  if (!TableName) return json({ error: "JOBS_TABLE_NAME is not configured." }, 503);
  const client = DynamoDBDocumentClient.from(new DynamoDBClient(awsClientOptions()));
  try {
    const { Item } = await client.send(new GetCommand({ TableName, Key: KEY, ConsistentRead: true }));
    return json({
      orchestrator: Item?.orchestrator ?? DEFAULT_SOFTWARE_PROMPTS.orchestrator,
      subagent: Item?.subagent ?? DEFAULT_SOFTWARE_PROMPTS.subagent,
    });
  } catch (error) {
    console.error("Failed to load software prompts", error);
    return json({ error: "Could not load system prompts. Please retry." }, 502);
  } finally { client.destroy(); }
}

export async function PATCH(request: Request) {
  let body;
  try { body = await request.json(); }
  catch { return json({ error: "Expected valid JSON." }, 400); }
  if (!body || (body.role !== "orchestrator" && body.role !== "subagent")) {
    return json({ error: "Choose an orchestrator or subagent prompt." }, 400);
  }
  const error = systemPromptError(body.prompt);
  if (error) return json({ error }, 400);
  const TableName = process.env.JOBS_TABLE_NAME;
  if (!TableName) return json({ error: "JOBS_TABLE_NAME is not configured." }, 503);
  const client = DynamoDBDocumentClient.from(new DynamoDBClient(awsClientOptions()));
  try {
    await client.send(new UpdateCommand({
      TableName, Key: KEY, UpdateExpression: "SET #role = :prompt",
      ExpressionAttributeNames: { "#role": body.role },
      ExpressionAttributeValues: { ":prompt": body.prompt },
    }));
    return json({ role: body.role, prompt: body.prompt });
  } catch (error) {
    console.error("Failed to save software prompt", error);
    return json({ error: "Could not save the system prompt. Your changes have not been saved." }, 502);
  } finally { client.destroy(); }
}
