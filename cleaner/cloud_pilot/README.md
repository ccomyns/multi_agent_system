# SEC cloud pilot

This command creates billable EC2 instances and, if the search finds matches,
paid OpenRouter requests. It runs independently of the local **SEC Test** button,
the RDS queue, and the admin monitor. Keep the operator machine online. It
stages the 100 processing copies, dispatches approved jobs, verifies results
and cleans up compute. The agent and document processing run in the cloud.

Use the project Python environment, an authenticated `research-admin` profile
in us-east-1 and the prepared [SEC sample](../README.md#sec-test-and-observability).
Complete [Mistral Nemo setup](../README.md#mistral-nemo-setup) first. The
operator checks the encrypted key before creating any EC2 resources.
Supply the following environment variables to the operator process.

| Variable | Value |
| --- | --- |
| PILOT_ACCOUNT | AWS account ID for the project |
| SHARED_DATA_BUCKET, PILOT_BUCKET_SUFFIX | Versioned central bucket name and expected suffix |
| PILOT_SUBNET, PILOT_SG | Subnet with internet egress and security group with no ingress |
| PILOT_AGENT_AMI | Project's x86-64 software builder AMI with the multi-agent user and Python environment |
| PILOT_WORKER_AMI | Ubuntu 24.04 x86-64 AMI |
| CODEX_AUTH_PARAMETER | `/financial-research-agents/codex/auth-json` |

Run `.venv/bin/python -m cleaner.cloud_pilot` from the repository root.
Each invocation creates a new job. The coordinator verifies the pinned Linux
CLI archive, checks the CLI version, and retrieves the ChatGPT login from
SSM into the dedicated Codex home on its encrypted temporary disk. API-key
auth fails the check. CPU workers receive only expiring, object-specific S3
URLs. The operator process holds the OpenRouter key.

Astra returns a structured `submit_cpu_job` call with the literal search
phrases. Two c6i.xlarge instances each take 50 documents. The controller
publishes the counts for Astra's `submit_inference_job` turn. Up to 2,048 hits
go to Mistral Nemo Flex on OpenRouter, one request per occurrence with up to
four concurrent requests. A separate EC2 worker checks evidence and groups deals.

Find `summary.json` under the printed S3 job prefix. The two rates use
elapsed request time including network latency.
Inspect `candidates.json.gz`, `inference/output.json.gz` and
`validation/output.json.gz` to trace a match. Validation decisions are
heuristic. Review findings before use. The pilot leaves its private S3
artifacts in place and does not publish company records.

If the controller loses connectivity, check the EC2 instances tagged
`CleanerPilot=<job ID>` and the IAM role and instance profile
`cleaner-<job ID>`. The EC2 guests schedule their own
shutdown on startup. The SSM read permission expires after 45 minutes.
