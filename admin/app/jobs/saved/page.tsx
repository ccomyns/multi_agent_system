import { SavedJobs } from "@/components/saved-jobs";

export default function SavedJobsPage() {
  return (
    <div className="app-shell app-layout">

      <div className="app-body">
        <main className="saved-jobs-main grid-surface">
          <SavedJobs />
        </main>
      </div>
    </div>
  );
}
