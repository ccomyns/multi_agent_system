import { Suspense } from "react";
import { Companies } from "./companies";

export const metadata = { title: "Companies · Research Control" };

export default function CompaniesPage() {
  return (
    <Suspense fallback={<main className="app-shell">Loading companies…</main>}>
      <Companies />
    </Suspense>
  );
}
