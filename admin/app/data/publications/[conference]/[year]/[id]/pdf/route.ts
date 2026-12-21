import { GetObjectCommand, S3Client, S3ServiceException } from "@aws-sdk/client-s3";
import { awsClientOptions } from "@/lib/aws";
import { paper, type PaperId } from "@/lib/publications";

const s3 = new S3Client(awsClientOptions());

export async function GET(request: Request, {params}: {params: Promise<PaperId>}) {
  const id = await params;
  const p = await paper(id);
  const bucket = process.env.SHARED_DATA_BUCKET;
  if (!bucket || !p?.s3_key || p.s3_bucket !== bucket ||
      p.s3_key !== `ai_conferences/${id.conference}/${id.year}/${id.id}.pdf`) {
    return new Response(null, {status: 404});
  }
  const range = request.headers.get("range");
  if (range && !/^bytes=\d+-\d*$/.test(range)) return new Response(null, {status: 416});
  try {
    const file = await s3.send(new GetObjectCommand({
      Bucket: bucket, Key: p.s3_key, Range: range || undefined,
    }), {abortSignal: request.signal});
    if (!file.Body) return new Response(null, {status: 404});
    const headers = new Headers({
      "Content-Type": "application/pdf", "Accept-Ranges": "bytes",
      "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff",
    });
    if (file.ContentLength != null) headers.set("Content-Length", String(file.ContentLength));
    if (file.ContentRange) headers.set("Content-Range", file.ContentRange);
    return new Response(file.Body.transformToWebStream(), {status: file.ContentRange ? 206 : 200, headers});
  } catch (error) {
    const status = error instanceof S3ServiceException ? error.$metadata.httpStatusCode : undefined;
    return new Response(null, {status: status === 416 || status === 404 ? status : 502});
  }
}
