import { NextRequest } from "next/server";

export async function POST(request: NextRequest) {
  const url = process.env.CLEANER_URL;
  const token = process.env.CLEANER_TOKEN;
  if (!url || !token || !/^https:\/\/|^http:\/\/127\.0\.0\.1:/.test(url)) {
    return Response.json({ error: "Data Cleaner is disabled. Configure the cleaner service to start a run." }, { status: 503 });
  }
  if (request.headers.get("origin") !== `${request.nextUrl.protocol}//${request.headers.get("host")}` ||
      !request.headers.get("content-type")?.startsWith("application/json")) {
    return Response.json({ error: "Invalid request origin." }, { status: 403 });
  }
  const body = await request.json().catch(() => null);
  if (!["sources", "runs", "run", "progress", "stop"].includes(body?.action) ||
      JSON.stringify(body).length > 4096) {
    return Response.json({ error: "Invalid cleaner request." }, { status: 400 });
  }
  try {
    const response = await fetch(`${url}/tools/${body.action}`, {
      method: "POST", redirect: "error", cache: "no-store",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(body), signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) {
      const message = response.status === 409 ? (await response.json()).error : "Cleaner request rejected.";
      return Response.json({ error: message }, { status: response.status });
    }
    return Response.json(await response.json(), { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "Cleaner service unavailable." }, { status: 502 });
  }
}
