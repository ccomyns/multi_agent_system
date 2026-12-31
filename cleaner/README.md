# Data Cleaner operator guide and implementation record

The [local demo](../README.md#data-cleaner) exercises the same queue, scripts,
attempt verification, publication and workflow dependencies as the service. The UI
runs a fixed SEC workflow, with optional extraction instructions in cloud mode.
For stage-by-stage work, estimates, custom prompts and authorized promotion use the
[agent skill](skills/data-engineering/SKILL.md). Neither entry point launches a website.

## SEC Test and observability

After the local install in the root README, run
`npm --prefix admin run cleaner:sec-test`. The command starts the loopback
broker on port 8675 and creates a server-only token in `admin/.env.local`.
It leaves a different configured broker alone. Check `tmp/sec-test.log`
for errors. To stop the service when idle, verify the PID in
`tmp/sec-test.pid` belongs to `python -m cleaner.sec_test` and send SIGTERM.
Rerun the same startup command after reboot or after stopping the broker.

The sample must contain `tmp/sec-ingest/pilot.json`, `processing-report.json`
and the corresponding `processing/<accession>.txt` files. The loader checks
100 distinct accession numbers and the SHA-256 and size of every processing
copy. These copies contain the primary form plus selected EX-2 and EX-99
exhibits. They stay outside Git. The broker registers the sample under
`raw/sec-pilot` and keeps its private PostgreSQL cluster, source copies and
output files in `tmp/cleaner-sec-test`. Local results accumulate across runs.

SEC Test rechecks the source and its 100-document count when pinning the
revision. The local pilot uses the normal parse, passage, extraction and
validation stages. The CPU extraction rule looks for company names after
explicit acquisition phrases and cites the matching block. All resulting
leads require review. The default local test uses no external service.
The optional OpenRouter mode and the cloud broker share the fixed extraction policy.
The current schema and matching
worker and service code must be deployed together. Older cleaner schemas
and stored runs are incompatible with this release.

The monitor at `/observability/cleaner/<request>` polls every 1.5 seconds.
The index lists up to 50 runs for the authenticated grant. Cancelling a run
keeps the monitor open until the worker allocations are released.

- CPU progress counts source files assigned to running shards and files
  in completed shards. The pilot assigns one filing per parsing shard.
  Profiling samples and discarded attempts never increase completion.
- Elapsed time starts at the first CPU registration and freezes at the
  terminal execution timestamp. The workflow estimate uses the median of
  up to ten successful runs with the same job, source revision and prompt.
  Without usable history, the stage estimate uses completed bytes over
  elapsed time. The UI waits for measurements before displaying an estimate.
- The OpenRouter card reports completed requests, planned requests, provider
  token counts and an estimated cost for completed requests. Both rates include
  network latency. They use cumulative request time for one consumer and
  elapsed time from first registration for multiple consumers. Provisional
  counters are fenced by lease generation and replaced by verified receipts.
- The agent tool `get_job_status` returns the same stage counters under
  `telemetry`. Worker reports use `/workers/usage` with the current lease.

## Mistral Nemo setup

Use a dedicated [OpenRouter inference key](https://openrouter.ai/settings/keys)
with a small spending limit. If your workspace supports model guardrails,
allow only `mistralai/mistral-nemo` on this key. Keep it out of prompts,
agent environments, admin environment files, worker images and Terraform.

From an interactive terminal at the repository root, sign in to the AWS
`research-admin` profile, then run the following once.

```bash
.venv/bin/python -m cleaner.configure_openrouter
```

The hidden prompt creates the SSM SecureString
`/financial-research-agents/cleaner/openrouter-api-key` in us-east-1.
It refuses to overwrite an existing parameter. Rotate through Parameter Store
and restart the controller to pick up the new value. Only the cleaner control
role gets a new permission to read that exact parameter. The cloud pilot and
opt-in local test use the operator's AWS profile. The EC2 Codex session keeps
its separate subscription login.

For the 100-filing UI test with paid extraction, stop the offline broker when
idle, then run `npm --prefix admin run cleaner:sec-test -- --openrouter`.
The paid test has its own local database in `tmp/cleaner-sec-test-openrouter`.
Confirm the SEC Test panel says Mistral Nemo Flex before submitting. This
test uses broad keyword matching and merges overlapping passages. It can make
many more API calls than the Astra pilot. Each consumer handles one request
at a time with up to 16 requests per lease and four consumers per job. Parsing
and validation run locally in this mode. To use EC2 and Astra for the same
input sample, see the [cloud pilot](cloud_pilot/README.md).

The trusted controller builds the chat request and forces the DeepInfra FP8
Flex endpoint, a strict response schema, and maximum input/output prices of
$0.0232/$0.024 per million tokens. Flex gives the same model lower scheduling
priority than Standard. No routing changes are allowed from a tool or prompt.
If the endpoint is unavailable, the controller cannot spend on a different
tier or model. The API receives the matching text and extraction instructions.
Review the [routing policy](openrouter.py) before changing price ceilings.

## Repository map

| Owner | Implementation and boundary |
|---|---|
| Admin | `admin/app/software/new/project-chooser.{tsx,module.css}` replaces the empty dialog. `admin/app/api/cleaner/route.ts` exposes sources, runs, run, progress and stop only. `admin/.env.example` lists server-side settings. One trusted admin deployment corresponds to one grant. |
| Agent runtime | Existing `infra/runtime/orch_software_builder/bin/orchestrator_software_runner.py` configures stdio MCP. Its `software_agents_mcp.py` calls `software_agents.py` with job and orchestrator identity, invokes the manager Lambda, and collects S3 descriptions. `codex_app_server.py` resumes the same local thread. The website runner requires GitHub, project credentials and commit validation. Cleaner reuses its AppServerClient in `agent.py`, with separate `mcp_server.py`, read-only workspace and durable completion inbox. The UI does not require a Codex VM. |
| Control service | `runtime.py`, `api.py`, `control.py`, `queue.py`, `service.py` and `001_cleaner.sql`. Existing project databases can disappear. Shared `aws_db_instance.shared_data` in `infra/shared_data.tf` survives, with no existing cleaner queue, writer pool or migration framework. The service uses its own six-connection maximum pool. |
| Storage and transforms | `storage.py`, `contracts.py`, `planning.py`, `scripts/*.py` and `worker.py`. Existing `aws_s3_bucket.shared_data` uses a project/account/suffix name, versioning, AES256 and public access blocking. No new bucket, ACL, retention change or production objects. No committed SEC inventory was found. |
| Compute | `providers.py`, `Dockerfile`, `Dockerfile.dockerignore`, `requirements*.txt`. Existing research EC2 templates have agent access. Batch Fargate runs reviewed CPU code. The controller calls OpenRouter directly. |
| Infrastructure | One local-state `infra/` root, provider lock and documented manual plan/review workflow. No repository CI definition or separate development root was found. `infra/cleaner.tf` is opt-in. `infra/cleaner_tests/defaults.tftest.hcl` uses mocked providers with plan-only targets. |
| Local verification | `fixture.py`, `fixtures/*.htm`, `pilot.py`, `testdb.py`, `preview.py`, `demo.py`, `tests/test_cleaner.py`, root `requirements-dev.txt` and `README.md`. |

## Operating model

A grant binds one principal to one cleaning job. Job IDs, tenant IDs and prefixes
are never accepted from tool callers. The cleaning job owns immutable revisions
and local aliases. The workflow pins the source during submission and each
subsequent step reads the preceding revision. Direct submissions resolve their
input once, including an optional explicit `revision`. Each submit immediately
returns `cleaning_job_id`, `execution_id`, `output` and `state`. A repeated
`invocation` must have identical arguments. An automatic key survives transport
failures on the same MCP host. Provide an explicit stable invocation when replay
may cross machines. Give deliberate reruns fresh keys.

| Tool | Example arguments |
|---|---|
| inspect_dataset | `{"name":"raw/sec-filings"}` |
| estimate_job_cost | Same fields as a submission. It may read candidates and estimate token counts locally. No allocation is created. |
| submit_cpu_job | `{"script":"scripts/parse_sec.py","input":"raw/sec-filings","output":"parsed/sec-filings/v1"}` |
| submit_cpu_job | `{"script":"scripts/find_acquisition_passages.py","input":"parsed/sec-filings/v1","output":"candidates"}` |
| submit_inference_job | `{"script":"scripts/extract_acquisitions.py","input":"candidates","output":"inference-output","constraints":{"max_cost_usd":5,"target_duration_minutes":60,"optimization":"cost"}}` |
| submit_cpu_job | `{"script":"scripts/validate_acquisitions.py","input":"inference-output","output":"validated-acquisitions"}` |
| get_job_status | `{"execution_id":43,"wait_seconds":30}` |
| cancel_job | `{"execution_id":43}` |
| publish_dataset | `{"revision":5,"target":"cleaned/acquisition-history"}` for the first promotion. Include `previous` with the current revision when advancing it. |

All transforms must match the reviewed bytes bundled in the worker. The adapter
automatically stages a matching local file or the packaged script. To add a task,
register a reviewed `process(document, context)` module in `planning.STAGES`,
declare the input kind, implement any new schema checks and reducer, then rebuild
the images. Do not enable arbitrary Python on the broker or controller. The four-stage
workflow and recorded inference are SEC-specific. The transfer, lease and provider
code is independent of the business fields.

The canonical document is the ordered block text joined with a single newline.
Offsets count Unicode code points and exclude the end. The retrieval tokenizer
counts non-whitespace runs. Context admission budgets for prompt and schema bytes plus formatting overhead.
Monetary numbers are in currency units, percentages in percentage points. Null means
unknown. Nested columns are JSON with column names in Parquet metadata. Inspect
`quality` and evidence, including review rows, before promotion. Local synthetic
revisions cannot be promoted. Shared readers must resolve `cleaner.shared_aliases`
through `cleaner.publications` within the authorized tenant and project. Never
discover accepted outputs via a bucket listing.

## Deployment order and inputs

1. Use an isolated development environment. Resolve the **existing public RDS
   configuration** first. The repository currently sets public accessibility and
   ingress from all IPv4 addresses on the shared database. Its VPC defines public
   subnets only. Supply private subnets with approved HTTPS egress and a secure
   database route for the service and recovery Lambda before enabling cloud work.
   The recovery Lambda uses those private subnets and a dedicated control
   security group with HTTPS egress and a PostgreSQL rule to the existing shared
   database group. Attach the control service to the same control group. The worker
   group has no database rule. Existing broad RDS ingress remains unchanged.
2. As the database owner run `psql -v ON_ERROR_STOP=1 -f cleaner/001_cleaner.sql`
   once against the shared development database using the approved connection.
   This creates only the new schema. Grant a dedicated service role schema USAGE,
   SELECT/INSERT/UPDATE on its tables and USAGE on its identity sequences. Keep
   application, agent and worker roles out of the schema. No backfill or existing
   job conversion is required. A fresh schema is required for this release.
3. From the repository root build `docker build -f cleaner/Dockerfile --target cpu .`
   and the `recovery` target separately. Supply the approved RDS CA at
   the DSN's sslrootcert path in the recovery image and controller. Publish
   approved images through the registry owner. Pin each deployed digest. CPU and
   recovery use existing same-region ECR repositories.
4. In the development root supply `var.cleaner` per `infra/cleaner.tf`. Required
   inputs are private subnet IDs, CPU and recovery image digests, HTTPS broker origin,
   root prefix, alert topic and DB secret ARN. The Secrets Manager value
   is the verified TLS PostgreSQL DSN. Provision the separate SSM credential
   described above. The repository does not supply deployment
   values, a private TLS ingress or an existing always-on cleaner host.
5. Run `terraform fmt -check -recursive`, backend-disabled init and validation in
   a copy retaining relative paths to admin slide files and src. Use
   `terraform test -test-directory=cleaner_tests` with a Terraform version supporting
   mock providers. In a separate development checkout with the actual backend,
   review the ordinary full plan before applying. Check IAM, network cost, existing
   resources, unexpected replacements, lifecycle changes and default-off behavior.
   Never copy state, secrets or plan files into version control.
6. Install `cleaner/requirements-controller.txt` on the service host. Run
   `python -m cleaner.runtime serve` and `python -m cleaner.runtime control`
   as separate supervised processes with the non-secret environment from
   `cleaner_runtime`. Use the control task role. Enable one scheduler for the scope.
   Default bind is loopback port 8674. Set `CLEANER_HOST` only behind trusted
   ingress. Publish only POST /workers/{register,claim,heartbeat,objects,complete,fail}
   over HTTPS to workers. Keep /tools private. Enforce edge rate and body limits.
   Keep the admin console behind trusted authentication. Use separate grants and
   separate storage roots per trust boundary.
7. Create a scope using `python -m cleaner.runtime job job.json` with keys
   `tenant`, `project`, `owner`, `objective` and `policy`. See `contracts.CloudPolicy`
   for all fields. Set provider to cloud. Configure the CPU hourly ceiling,
   egress rate, budget, worker and timeout caps and image digest. Keep
   `paid` and `external_inference` false until approval. Authorize shared names via
   `targets`. Configure `CLEANER_PLATFORM_USD` explicitly. Its default is zero.
8. Register a committed inventory using `python -m cleaner.runtime register source.json`.
   Provide `job`, `name` such as raw/sec-filings, `items` matching `contracts.Source`
   and a boolean `public_sec` (defaults false). Keys are relative to CLEANER_ROOT.
   Supply actual version IDs, byte sizes, estimated expanded sizes and SHA-256
   digests from ingest. Never substitute an ETag. Inventory and classify existing
   keys before registering them. The command does not crawl EDGAR or move originals.
   Keep restricted excerpts and prompts out of external inference.
9. Provision a random 32-byte bearer token per scope. `CLEANER_GRANTS` points to
   a private JSON file mapping `cleaner.contracts.digest(token)` to
   `{"job":3,"publisher":false}`. Use a separate publisher grant. The digest
   helper hashes the JSON-encoded string. Set `CLEANER_URL` and `CLEANER_TOKEN`
   only in the admin server or scoped agent environment. Rotate grants by restarting
   the broker. Set `CLEANER_ENABLED=1` for submissions and `CLEANER_DISPATCH=1`
   and `CLEANER_OPENROUTER=1` on the controller only after deployment and limits are approved.
10. For an existing Codex client register the stdio command
    `python -m cleaner.mcp_server` from the repository root. For the standalone
    conversation set a dedicated absolute `CODEX_HOME` with Codex authentication
    and a per-job `CLEANER_WORKSPACE`. Run `python -m cleaner.agent task.txt`.
    It registers the tools and loads the skill. Reuse the same workspace and task
    to resume. Following complete VM loss, a replacement can recover the server
    state and pending events with the same scoped grant. The conversation history
    itself requires the original persisted Codex home and workspace.

## Operations and cost

The feature creates zero infrastructure by default. When enabled, IAM roles
(execution, application, control, recovery), policies, HTTPS-only outbound worker
security group, control security group and DB ingress, Batch environment, queue and job definition have no provisioned
idle worker fleet. Fargate usage is billable on dispatch. The application role has
no data or provisioning policies. Recovery invokes a 512 MiB Lambda every minute
via an EventBridge rule, target and invoke permission. Two retained log groups, a
metric filter and an alarm incur usage and monitoring costs. Existing RDS, S3,
registry, secret storage, service hosting, network paths, NAT, egress and approved
OpenRouter usage have separate costs. Measure them in the target region.

- Before an approved smoke test inspect and estimate one small frozen public shard.
  Check grant isolation, signed conditional PUT and versioned GET through each
  network path. Test CPU first, then enable inference with a low approved cap.
  Compare tokens and timings with the provider bill. Verify terminal Batch state.
- Reservations cover configured hourly ceilings for the timeout plus two minutes
  and estimated transfer. Admission serializes job and platform reservations.
  The ledger is cumulative. Reported spend is elapsed allocation time at the
  configured ceiling plus estimated transfer and token cost. API admission
  reserves three attempts at the conservative prompt bound and full output cap.
  If an attempt lacks a receipt the ledger retains the full API estimate as
  spend to cover ambiguous charges. Compare it to provider invoices.
  It is not a reconciled bill. Billing delays, storage and retries can cause drift.
  The scheduled reaper flags stalled executions, budget pressure, ambiguous creates
  and failed cleanup. Inspect the recovery log and alert topic when the alarm fires.
- To drain, disable new submissions, stop dispatch, cancel outstanding workflows or
  executions, and leave the reaper running. Check `allocations_remaining` for every
  stage and verify inventory by exact allocation label. A create timeout remains STARTING until inventory confirms ownership.
  Investigate unmatched labels manually before reissuing a launch. Never delete
  unrecognized resources. An execution's success alone does not prove deallocation.
- Lost leases retry at most three attempts. Inspect status review inputs and
  shard_attempts for permanent failures. Fix the source or reviewed code, submit a
  new execution against the pinned upstream revision and use a new invocation.
  Replaying validation reuses saved responses. Abandoned attempt cleanup is
  manual. Preserve all referenced versions, including those under jobs.
- Roll back after drain by pinning the previous worker images and restoring a
  previously verified shared pointer through a reviewed DBA transaction. Keep
  revisions and manifests. Review removal of only cleaner-specific resources.

## Verification and remaining gates

From the repository root after the local install, run the following checks.

```bash
.venv/bin/python -m cleaner.demo
.venv/bin/python -m cleaner.pilot
CLEANER_TEST_DB=1 .venv/bin/python -m unittest discover -s tests -v
.venv/bin/python -c 'import boto3.dynamodb.types, unittest; unittest.main(module=None, argv=["unittest","discover","-s","infra/tests"])'
```

- Database tests exercise concurrent budget admission, lease fencing, cancellation,
  empty inputs, cleanup, publication races and a mocked OpenRouter workflow.
  HTTP tests verify model routing, price ceilings, response validation and
  credential handling without sending documents or incurring API charges.
- The synthetic pilot processed 1,019 bytes across four filings in roughly
  2 ms in memory, with 74 whitespace tokens in three candidates. Retrieval,
  conditional extraction, precision and recall were each 1/1 with recorded
  answers. Provider cost was zero. This tiny deterministic regression cannot
  estimate real throughput, quality or backfill spend. No approved labeled
  public pilot inventory or production quality thresholds were supplied.
- Current bounds include 16 MiB indivisible work units, 32 MiB transfer objects
  and a single reducer with a 100,000 finding guard. Outliers fail closed.
  Independent row-range splitting, large-file compaction, OCR, distributed
  reduction, arbitrary generated code, invoice reconciliation, live RDS 18,
  private networking, S3 policy compatibility, live OpenRouter extraction, the full
  environment plan and an approved stratified holdout pilot remain unverified
  or outside this implementation. Keep paid dispatch disabled pending review.
