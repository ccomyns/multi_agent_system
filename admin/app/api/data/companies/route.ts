import { isDirectory } from "@/lib/directories";
import { companyPool } from "@/lib/company-db";
import { search } from "@/lib/company-search";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const kind = params.get("kind") ?? "";
  const q = (params.get("q") ?? "").trim();
  const page = Number(params.get("page") ?? "1");
  if (!isDirectory(kind) || !Number.isSafeInteger(page) || page < 1 || q.length > 150 || q.includes("\0")) {
    return Response.json({ error: "Invalid company search." }, { status: 400 });
  }
  try {
    const data = await search(companyPool(), { q, page, kind });
    return Response.json(data, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("Company search failed", error instanceof Error ? error.name : "Unknown error");
    return Response.json(
      { error: "Companies are unavailable. Check that the shared database import has finished." },
      { status: 503 },
    );
  }
}
