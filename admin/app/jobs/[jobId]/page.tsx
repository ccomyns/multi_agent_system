import { notFound } from "next/navigation";
import { JOB_ID_PATTERN } from "@/lib/jobs";
import { JobMonitor } from "@/components/job-monitor";
import { Sidebar } from "@/components/sidebar";

export default async function JobPage({
  params,
}: {
  params: Promise<{ jobId: string }>;
}) {
  const { jobId } = await params;
  if (!JOB_ID_PATTERN.test(jobId)) notFound();

  return (
    <div className="app-shell app-layout">
      <Sidebar />

      <div className="app-body">
        <main className="job-monitor-main">
          <JobMonitor jobId={jobId} />
        </main>
      </div>
    </div>
  );
}
