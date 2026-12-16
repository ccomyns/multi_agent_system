import { AgentTelemetryDetail } from "@/components/agent-telemetry-detail";

export default async function SubagentDetailPage({
  params,
}: {
  params: Promise<{ jobId: string; agentId: string }>;
}) {
  const { jobId, agentId } = await params;
  return (
    <div className="app-shell app-layout">
      <div className="app-body">
        <main className="job-result-main">
          <AgentTelemetryDetail jobId={jobId} agentId={agentId} />
        </main>
      </div>
    </div>
  );
}
