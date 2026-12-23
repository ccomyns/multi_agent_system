import { notFound } from "next/navigation";
import { slideJob } from "@/lib/slide-store";
import { GenerationChat } from "../../generation-chat";

export default async function SlideConversation({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const job = await slideJob(id);
  if (!job) notFound();
  return <GenerationChat key={id} id={id} brief={job.original_task} initialPhase={job.phase}
    initialEvents={job.slide_events} />;
}
