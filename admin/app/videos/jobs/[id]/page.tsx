import { notFound } from "next/navigation";
import { videoJob } from "@/lib/video-store";
import { GenerationChat } from "../../../slides/generation-chat";

export default async function VideoJob({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const job = await videoJob(id);
  if (!job) notFound();
  return (
    <GenerationChat
      kind="videos"
      key={id}
      id={id}
      brief={job.original_task}
      initialEvents={job.video_events}
    />
  );
}
