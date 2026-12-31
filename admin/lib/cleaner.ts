export type Catalog = {
  sources: { name: string; revision: number; documents: number }[];
  enabled: boolean;
  local: boolean;
  external_inference: boolean;
};

export type Stage = {
  execution_id: number;
  kind: "parsed" | "candidates" | "responses" | "events";
  state: string;
  compute: "cpu" | "api";
  model: string | null;
  tier: string | null;
  requests: number | null;
  planned_requests: number | null;
  estimated_api_usd: number | null;
  requested_at: string | null;
  registered_at: string | null;
  elapsed_seconds: number | null;
  eta_seconds: number | null;
  active: number;
  allocated: number;
  launched: number;
  remaining: number;
  total: number;
  completed: number;
  processing: number;
  prompt_tokens: number | null;
  input_tokens: number | null;
  output_tokens: number | null;
  input_tps: number | null;
  output_tps: number | null;
};

type Deal = {
  id: string; target: string | null; acquirer: string | null; closed: string | null;
  currency: string | null; cash_paid: number | null; net_consideration: number | null; review: string;
};

export type Run = {
  request: string; stage: number; state: string; done: boolean; error?: string; output?: string;
  allocations_remaining: number; revision?: number; quality?: { rows: number; review: number };
  sample?: Deal[] | string; stages: Stage[]; local: boolean; external_inference: boolean; documents: number; source: string;
  elapsed_seconds: number | null; remaining_seconds: number | null;
};

export async function cleaner<T>(action: "sources" | "runs" | "run" | "progress" | "stop", fields = {}, signal?: AbortSignal): Promise<T> {
  const response = await fetch("/api/cleaner", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action, ...fields }), signal, cache: "no-store",
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Could not reach Data Cleaner.");
  return result;
}
