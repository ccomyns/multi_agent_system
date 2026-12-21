import { notFound } from "next/navigation";
import { connection } from "next/server";
import { peoplePool } from "@/lib/shared-db";
import { PeopleTable } from "../people-table";

export const metadata = { title: "People · Research Control", robots: { index: false, follow: false } };

export default async function AlumniPage({ params }: { params: Promise<{ group: string }> }) {
  const { group } = await params;
  if (group !== "uva-pkp" && group !== "nccs") notFound();
  await connection();
  const uva = group === "uva-pkp";
  const { rows } = await peoplePool().query<{ id: number; cells: (string | null)[] }>(
    uva
      ? `SELECT id, ARRAY[name,grad_year::text,to_char(collected_on,'FMMonth YYYY'),company_name,business_title] AS cells
     FROM people.uva_pkp ORDER BY lower(name),id`
      : `SELECT id, ARRAY[name,description] AS cells FROM people.nccs ORDER BY lower(name),id`,
  );
  return <PeopleTable key={group} group={group} rows={rows} />;
}
