import type { Directory } from "@/lib/directories";

type Company = { company_id: string; name: string } & (
  | {
      primary_ticker: string | null;
      primary_exchange: string | null;
      sector: string | null;
      hq_city: string | null;
      hq_country: string | null;
    }
  | { website: string | null; status: string; vc_count: number; latest_investment_year: number | null }
  | { website: string | null; firm_type: string; private_count: number; public_count: number }
);
export type Results = { companies: Company[]; page: number; pageSize: number; total: number };

export async function listCompanies(
  kind: Directory,
  q: string,
  page: number,
  signal: AbortSignal,
): Promise<Results> {
  const response = await fetch(
    "/api/data/companies?" + new URLSearchParams({ kind, q, page: String(page) }),
    { signal },
  );
  const result = await response.json();
  if (!response.ok) throw Error(result.error);
  return result;
}
