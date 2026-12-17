import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import { bucket, db, failure, loadDeck, s3, table } from "@/lib/slide-store";
import { validPresentation } from "@/app/slides/schema";

type Context = { params: Promise<{ id: string }> };

export async function GET(_: Request, { params }: Context) {
  const result = await loadDeck((await params).id);
  return result ? Response.json(result.deck) : failure("Deck unavailable.", 404);
}

export async function PUT(request: Request, { params }: Context) {
  const { id } = await params;
  const result = await loadDeck(id);
  if (!result) return failure("Deck unavailable.", 404);
  const input = await request.json().catch(() => null);
  const { deck, item } = result;
  const brief = input?.brief;
  if (input?.updatedAt !== deck.updatedAt) return failure("Deck changed. Reload before editing.", 409);
  if (
    !validPresentation(input) ||
    input.slides.length !== deck.slides.length ||
    typeof brief !== "string" ||
    brief.length > 16000 ||
    input.slides.some((slide, i) => {
      const prior = deck.slides[i];
      return (
        slide.type !== prior.type ||
        (slide.type === "content" && prior.type === "content" && slide.asset !== prior.asset)
      );
    })
  )
    return failure("Invalid changes.", 400);
  const updatedAt = new Date().toISOString();
  const deckKey = "decks/" + id + "/versions/" + crypto.randomUUID() + "/deck.json";
  const next = { ...deck, title: input.title, slides: input.slides, brief, updatedAt };
  const body = JSON.stringify(next);
  if (Buffer.byteLength(body) > 512000) return failure("Deck is too large.", 413);
  await s3.send(
    new PutObjectCommand({ Bucket: bucket, Key: deckKey, Body: body, ContentType: "application/json" }),
  );
  try {
    await db.send(
      new UpdateCommand({
        TableName: table,
        Key: { id },
        ConditionExpression: "deckKey=:old",
        UpdateExpression: "SET deckKey=:key, title=:title, updatedAt=:now",
        ExpressionAttributeValues: {
          ":key": deckKey,
          ":old": item.deckKey,
          ":title": next.title,
          ":now": updatedAt,
        },
      }),
    );
  } catch (error) {
    if (error instanceof ConditionalCheckFailedException)
      return failure("Deck changed. Reload before editing.", 409);
    throw error;
  }
  return Response.json(next);
}
