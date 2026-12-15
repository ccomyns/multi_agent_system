import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { awsClientOptions } from "@/lib/aws";
import { JOB_ID_PATTERN } from "@/lib/jobs";

export async function GET(_request: Request, context: { params: Promise<{ jobId: string }> }) {
  const { jobId } = await context.params;
  const Bucket = process.env.AGENT_WORKSPACE_BUCKET_NAME;
  if (!JOB_ID_PATTERN.test(jobId)) return new Response(null, { status: 400 });
  if (!Bucket) return new Response(null, { status: 503 });
  const client = new S3Client(awsClientOptions());
  try {
    const { Body, Metadata } = await client.send(new GetObjectCommand({
      Bucket, Key: `jobs/${jobId}/orchestrator/preview.jpg`,
    }));
    if (!Body) return new Response(null, { status: 404 });
    const website = Metadata?.website;
    return new Response(new Uint8Array(await Body.transformToByteArray()), {
      headers: {
        ...(website && /^https:\/\/[a-z0-9-]+\.vercel\.app$/i.test(website) ? { "X-Preview-Website": website } : {}),
        "Content-Type": "image/jpeg",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, max-age=86400",
      },
    });
  } catch (error) {
    const missing = error instanceof Error && error.name === "NoSuchKey";
    if (!missing) console.error("Website preview read failed", error);
    return new Response(null, { status: missing ? 404 : 502 });
  } finally {
    client.destroy();
  }
}
