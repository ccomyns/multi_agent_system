import {
  GetObjectCommand,
  S3Client,
  S3ServiceException,
} from "@aws-sdk/client-s3";
import { filmName } from "@/app/videos/catalog";
import { bucket, video } from "@/lib/video-store";
import { awsClientOptions } from "@/lib/aws";

const s3 = new S3Client(awsClientOptions());
const types = new Map([
  ["poster.jpg", "image/jpeg"],
  ["captions.vtt", "text/vtt; charset=utf-8"],
]);

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string; asset: string }> },
) {
  const { id, asset } = await params;
  const item = await video(id);
  const type =
    asset === filmName(item?.revision) ? "video/mp4" : types.get(asset);
  if (!type || !bucket || !item) return new Response(null, { status: 404 });
  const range = request.headers.get("range");
  if (range && !/^bytes=(?:\d+-\d*|-\d+)$/.test(range))
    return new Response(null, { status: 416 });
  try {
    const result = await s3.send(
      new GetObjectCommand({
        Bucket: bucket,
        Key: `videos/${id}/${asset}`,
        Range: range || undefined,
      }),
      { abortSignal: request.signal },
    );
    if (!result.Body) return new Response(null, { status: 404 });
    const headers = new Headers({
      "Content-Type": type,
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
    });
    if (result.ContentLength != null)
      headers.set("Content-Length", String(result.ContentLength));
    if (result.ContentRange) headers.set("Content-Range", result.ContentRange);
    return new Response(result.Body.transformToWebStream(), {
      status: result.ContentRange ? 206 : 200,
      headers,
    });
  } catch (error) {
    const status =
      error instanceof S3ServiceException && error.$metadata.httpStatusCode;
    return new Response(null, {
      status: status === 416 || status === 404 ? status : 502,
    });
  }
}
