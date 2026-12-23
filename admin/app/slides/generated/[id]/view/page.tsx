import { notFound } from "next/navigation";
import { loadDeck } from "@/lib/slide-store";
import { Editor } from "../../../editor";

export default async function DeckViewer({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const result = await loadDeck(id);
  if (!result) notFound();
  return <Editor key={id} initial={result.deck} cloud />;
}
