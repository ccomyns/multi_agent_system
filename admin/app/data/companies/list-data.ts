type Company = {
  company_id: string;
  name: string;
  primary_ticker: string | null;
  primary_exchange: string | null;
  sector: string | null;
  hq_city: string | null;
  hq_country: string | null;
};
export type Results = { companies: Company[]; page: number; pageSize: number; total: number };

async function request(q: string, page: number, signal?: AbortSignal): Promise<Results> {
  const response = await fetch("/api/data/companies?" + new URLSearchParams({ q, page: String(page) }), {
    signal,
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error);
  return result;
}

// Share the catalog's in-flight request with the list, including during navigation.
let first: { expires: number; request: Promise<Results> } | undefined;
export function listCompanies(q = "", page = 1, signal?: AbortSignal) {
  if (q || page !== 1) return request(q, page, signal);
  if (!first || first.expires < Date.now()) {
    const pending = request("", 1);
    first = { expires: Date.now() + 30000, request: pending };
    pending.catch(() => {
      if (first?.request === pending) first = undefined;
    });
  }
  return first.request;
}
