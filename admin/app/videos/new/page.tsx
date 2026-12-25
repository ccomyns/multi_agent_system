import { configured } from "@/lib/video-store";
import { templateFor, templates } from "../catalog";
import { Composer } from "./composer";

export default async function NewVideo({
  searchParams,
}: {
  searchParams: Promise<{ template?: string }>;
}) {
  const id = (await searchParams).template;
  return (
    <Composer
      selected={templateFor(id)?.id ?? templates[0].id}
      configured={configured}
    />
  );
}
