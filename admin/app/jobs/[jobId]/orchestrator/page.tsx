import { AgentTelemetryDetail } from "@/components/agent-telemetry-detail";
import { Sidebar } from "@/components/sidebar";

export default async function OrchestratorDetailPage({
  params,
}: {
  params: Promise<{ jobId: string }>;
}) {
  const { jobId } = await params;
  return (
    <div className="app-shell app-layout">
      <Sidebar />
      <div className="app-body">
        <main className="job-result-main">
          <AgentTelemetryDetail
            jobId={jobId}
          />
        </main>
      </div>
    </div>
  );
}
