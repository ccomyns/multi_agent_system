import { JOB_ID_PATTERN, parsePublishedWebsite } from "./jobs";

export type Website = {
  projectId: string;
  jobId: string;
  title: string;
  url: string;
  updatedAt: string;
};

function projectTitle(name: string) {
  return name.replace(/-[0-9a-f]{8}$/i, "").split(/[-_]+/).filter(Boolean)
    .map(part => /^(ai|ui|api|s3|rl|lio)$/i.test(part) ? part.toUpperCase() : part[0].toUpperCase() + part.slice(1))
    .join(" ") || name;
}

// A project can have many deploys and even change its public alias.
export function addPublication(sites: Map<string, Website>, item: Record<string, unknown>) {
  const jobId = item.job_id;
  if (item.type_of_job !== "software_builder" || item.status !== "completed" ||
      typeof jobId !== "string" || !JOB_ID_PATTERN.test(jobId)) return;
  const site = parsePublishedWebsite(item.published_website);
  if (!site || !Number.isFinite(Date.parse(site.publishedAt))) return;
  const previous = sites.get(site.projectId);
  if (previous) {
    const difference = Date.parse(previous.updatedAt) - Date.parse(site.publishedAt);
    if (difference > 0 || (difference === 0 && previous.jobId >= jobId)) return;
  }
  sites.set(site.projectId, {
    projectId: site.projectId, jobId, title: projectTitle(site.projectName),
    url: site.url, updatedAt: site.publishedAt,
  });
}
