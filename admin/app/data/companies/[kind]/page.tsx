import { Suspense } from "react";
import { notFound } from "next/navigation";
import { isDirectory } from "@/lib/directories";
import { Companies } from "../companies";

export default async function DirectoryPage({ params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  if (!isDirectory(kind)) notFound();
  return (
    <Suspense fallback={<main className="app-shell">Loading…</main>}>
      <Companies key={kind} kind={kind} />
    </Suspense>
  );
}
