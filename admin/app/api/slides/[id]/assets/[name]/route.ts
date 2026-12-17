import { GetObjectCommand } from "@aws-sdk/client-s3";
import { validAsset } from "@/app/slides/schema";
import { bucket, failure, metadata, s3 } from "@/lib/slide-store";

export async function GET(_: Request, { params }: { params: Promise<{ id: string; name: string }> }) {
  const { id, name } = await params;
  if (!validAsset(name)) return failure("Invalid asset.", 400);
  const item = await metadata(id);
  if (!item || (name !== "thumbnail.png" && !item.assets.includes(name)))
    return failure("Image unavailable.", 404);
  const key = item.assetPrefix + (name === "thumbnail.png" ? name : "assets/" + name);
  const result = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  return new Response(result.Body!.transformToWebStream(), {
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
