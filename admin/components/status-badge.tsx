import type { JobStatus as Status } from "@/lib/jobs";

const labels: Record<Status, string> = {
  running: "Running",
  completed: "Completed",
  failed: "Failed",
  initializing: "Initializing",
};

export function StatusBadge({ status }: { status: Status }) {
  return (
    <span className={`status-badge status-${status}`}>
      <span className="status-indicator" aria-hidden="true" />
      {labels[status]}
    </span>
  );
}
