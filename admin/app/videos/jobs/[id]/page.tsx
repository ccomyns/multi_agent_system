import { notFound, redirect } from "next/navigation";
import { activeVideoJob, video, videoJob } from "@/lib/video-store";
import {
  GenerationChat,
  type VideoTurn,
} from "../../../slides/generation-chat";

export default async function VideoJob({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const job = await videoJob(id);
  if (!job) notFound();

  if (job.next_id) {
    const visited = new Set([id]);
    let latest = job;
    while (latest.next_id) {
      if (visited.has(latest.next_id)) notFound();
      visited.add(latest.next_id);
      const next = await videoJob(latest.next_id);
      if (!next) notFound();
      latest = next;
    }
    redirect("/videos/jobs/" + latest.job_id);
  }
  if (job.status === "completed") {
    const active = await activeVideoJob();
    if (active?.parent_id === id) redirect("/videos/jobs/" + active.job_id);
  }
  const history: VideoTurn[] = [];
  const seen = new Set([id]);
  let parentId = job.parent_id;
  while (parentId) {
    if (seen.has(parentId)) notFound();
    seen.add(parentId);
    const [parent, item] = await Promise.all([
      videoJob(parentId),
      video(parentId),
    ]);
    if (!item || parent?.status !== "completed") notFound();
    history.push({
      id: parentId,
      brief: parent.original_task,
      events: parent.video_events,
      result: { title: item.title, seconds: item.seconds },
    });
    parentId = parent.parent_id;
  }
  const item = job.status === "completed" ? await video(id) : undefined;
  return (
    <GenerationChat
      kind="videos"
      key={id}
      id={id}
      brief={job.original_task}
      initialEvents={job.video_events}
      initialVideo={item && { title: item.title, seconds: item.seconds }}
      history={history.reverse()}
    />
  );
}
