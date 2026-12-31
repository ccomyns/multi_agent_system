# Multi-Agent Software Builder

The admin console opens the website library at `/software`. Select **New Project**
at `/software/new`, then **Data Miner** to open the builder. Choose or create a GitHub repository
and S3 project, optionally select a managed PostgreSQL database, then submit
the task and system prompts. A launch starts a billable EC2 instance.

## Data Cleaner

Select **Data Cleaner** under **New Project** for the SEC acquisition workflow.
Both submission and paid dispatch default to off. The [operator guide](cleaner/README.md)
covers the scoped MCP tools, deployment inputs, limits and verification results.

For a no-cloud run, install the local dependencies once using Python 3.11 as
a non-root user. The demo creates a temporary PostgreSQL cluster and local files.

```bash
python3.11 -m venv .venv
.venv/bin/python -m pip install -r cleaner/requirements-local.txt
```

### SEC Test and live progress

With the prepared 100-document SEC sample under `tmp/sec-ingest`, run
`npm --prefix admin run cleaner:sec-test` from the repository root. This starts
a local service for the test and configures the admin server. After reboot,
run the same command again. Start the admin app with `npm --prefix admin run dev`
if needed. Choose **Data Cleaner → SEC Test**. The monitor opens automatically.
Reopen a run from **Observability → Data Cleaner**.

This local run uses four CPU processes for parsing and rules for extraction.
Findings require manual review. For paid Mistral Nemo Flex extraction, see
[OpenRouter setup](cleaner/README.md#mistral-nemo-setup).
See the [monitor guide](cleaner/README.md#sec-test-and-observability) for
input files, timing, storage and cloud telemetry.

### Four-document fixture demo

Run **`.venv/bin/python -m cleaner.demo`** from the repository root. Expect four
successful stages and `Recipe · 2025-04-14 · 69.64% · USD 58.8M cash · USD 87.6M net`.
The model responses are recorded fixture data. No AWS or model credentials are used.

To try the same demo in the admin console, start both processes from the same shell
with the following temporary settings. Use an unused admin port. Stop the preview
when done. All preview data is disposable.

```bash
export CLEANER_TOKEN="$(.venv/bin/python -c 'import secrets;print(secrets.token_urlsafe(32))')"
export CLEANER_URL=http://127.0.0.1:8674
.venv/bin/python -m cleaner.preview &
preview_pid=$!
(cd admin && npm run dev -- --hostname 127.0.0.1 --port 3764)
kill -TERM "$preview_pid"
```

Open [Data Cleaner](http://127.0.0.1:3764/software/new?pipeline=cleaner), select
`raw/sec-filings`, and choose **Run demo**. The run URL survives a browser reload.
The rest of the admin console still uses its normal configuration.

## Architecture

The Next.js server validates the selection and writes the job, repository
assignment and active-job lock in one DynamoDB transaction. It launches the
Software Builder EC2 template with the job ID and `software_builder` type.
Only one job can run at a time. The orchestrator uses scoped credentials to
work in the selected repository and project, delegates research to isolated
subagents and can publish to Vercel. End Job requests a graceful finish so
the orchestrator can publish before releasing the lock.

- `admin/` contains the UI and server routes.
- `infra/` defines the infrastructure and packages both runtimes.
- [Orchestrator runtime](infra/runtime/orch_software_builder/README.md) covers
  the conversation loop, prompts, telemetry and shutdown.
- `infra/runtime/subagent_software_builder/` contains the research worker.
- `src/` contains the credential brokers, publisher and agent lifecycle Lambdas.

## Admin console

The website library reads all completed software jobs with a published website.
Each Vercel project appears once, sorted by its latest publication date. Open a
card to visit the site, or use its history icon to inspect the associated job.
The library refreshes every minute while visible and when returning to the tab.

The orchestrator uses its installed Playwright browser to capture the published
Vercel homepage before marking a run complete. The private JPEG lives at
`jobs/<job_id>/orchestrator/preview.jpg` in the agent workspace. If capture
fails or the site requires authentication, the card still links to the site.
The admin server reads these previews using its existing workspace permissions.

Saved Jobs lists software builds. Project Management browses S3 folders and
database tables. Select an orchestrator to open telemetry and the published
website link when available.

Successful launches navigate to `/jobs/<job_id>`. That page polls a
server-side monitor endpoint which combines compact job and subagent DynamoDB
projections with the live orchestrator EC2 state. Full S3 telemetry and event
history are loaded only when an orchestrator or subagent card is opened. The
browser receives only normalized monitor data, never AWS credentials.

Terraform creates a `<project>-admin-server` IAM user for this server, but it
does **not** create access keys. Long-lived secrets must stay out of Terraform
state and out of this repository. After applying, create a key yourself (or
prefer a short-lived credential source such as an assumed role / SSO profile)
and put it only in a local, gitignored environment such as `admin/.env.local`
or your shell's AWS credential chain:

```bash
terraform output admin_server_iam_user_name
aws iam create-access-key --user-name "$(terraform output -raw admin_server_iam_user_name)"
```

The user's policy spans DynamoDB (job table transactions and read access to
subagent state), EC2 (`RunInstances`, `CreateTags`, `DescribeInstances`, and
`TerminateInstances` limited to instances tagged `Role=orchestrator`), IAM
(`PassRole` for the orchestrator instance profile, restricted to EC2), and S3
(inspection of the system's data buckets plus project creation in global memory).

Use a supported Node.js LTS release. Node 24 is specified in `admin/.nvmrc`.

```bash
cd admin
# Use Node 24 (nvm use if you use nvm)
npm ci
npm run dev
```

Open `http://localhost:3000`.

Configure `admin/.env.local` from `admin/.env.example`. Use the Terraform
outputs for the jobs, state and repository assignments tables, workspace and
global memory buckets, and `SOFTWARE_BUILDER_ORCHESTRATOR_LAUNCH_TEMPLATE_ID`.
Set the matching AWS region. The template version defaults to `$Default`.
Provision the Codex auth JSON as a SecureString at the path reported by
`terraform output -raw codex_auth_ssm_parameter_name`.


Frontend validation:

```bash
npm run lint
npm run typecheck
node --test tests/*.test.mjs
npm run build
npm audit
```

## Lambda Tests

Create a local environment and run the unit tests:

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements-dev.txt
.venv/bin/python -m unittest discover -s tests -v
.venv/bin/python -m unittest discover -s infra/tests -v
node --test tests/github_token_broker.test.mjs
```

The tests cover the configured agent boundary, over-capacity rejection,
idempotent request IDs, launch failure handling, terminal-artifact termination,
termination reconciliation, and project-scoped credential issuance.

## GitHub writer credential boundary

The admin/provisioner GitHub App and the orchestrator/writer GitHub App are
separate identities. The writer App should have only repository
`Contents: Read and write` (GitHub also supplies metadata read access). Install
it on the organization repositories it may serve. The infrastructure then
reduces each issued installation token to one trusted repository ID, so an
orchestrator never receives the App PEM and cannot request another repository
in the broker payload.

Terraform defines the broker Lambda, its dedicated IAM role, a dedicated KMS
key, and an admin-only DynamoDB repository-assignment table. The only runtime
identity allowed to call `ssm:GetParameter` and `kms:Decrypt` for the writer key
is the broker role. The orchestrator role can invoke the broker but has no
access to the assignment table, PEM parameter, or KMS key. Subagents have none
of those permissions.

Copy the non-secret example variables, set the writer App's Client ID, and set
the software builder's Git author name and verified GitHub email. Prefer the
personal account's GitHub no-reply email when that account is connected to the
Vercel Pro team. An App ID, client secret, installation ID, or PEM contents do
not belong in this file:

```bash
cd infra
cp terraform.tfvars.example terraform.tfvars
```

After reviewing and applying Terraform, create the SecureString out of band.
Terraform deliberately does not manage an `aws_ssm_parameter` value because a
managed value would be copied into Terraform state. Run this with the same
deployer/admin AWS profile used for Terraform, not the restricted admin-server
application credentials:

```bash
WRITER_PEM_PATH="/absolute/path/to/cody-software-builder-writer.private-key.pem"

aws ssm put-parameter \
  --region us-east-1 \
  --name "$(terraform output -raw github_writer_private_key_ssm_parameter_name)" \
  --description "Private key for the GitHub software-builder writer App" \
  --type SecureString \
  --key-id "$(terraform output -raw github_writer_private_key_kms_key_arn)" \
  --value "file://$WRITER_PEM_PATH"
```

Use `--overwrite` only when intentionally rotating an existing key. You can
verify the parameter's metadata without printing its decrypted value:

```bash
aws ssm describe-parameters \
  --region us-east-1 \
  --parameter-filters \
    "Key=Name,Option=Equals,Values=$(terraform output -raw github_writer_private_key_ssm_parameter_name)"
```

The software-builder submit API atomically creates the job and an immutable
item in the `github_repository_assignments_table_name` output with
`job_id`, GitHub's numeric `github_repository_id`, and
`github_repository_full_name`. The broker accepts only `job_id` and
`orchestrator_instance_id`; it obtains repository scope from that trusted
record, verifies the active job and EC2 assignment, and asks GitHub for an
installation token limited to that repository and `contents:write`. GitHub
installation tokens expire after one hour.

The software-builder runner uses the first token to clone the assigned
repository, then refreshes its GitHub write token in the background five minutes
before the broker-reported expiry (normally about every 55 minutes). The token
is stored atomically in a mode-0600 file outside the repository, scoped to the
job and orchestrator, and removed when the runner exits. Git's repository-local
credential helper reads this cache and requests a fresh write token directly
when the cache is missing or near expiry. Failed scheduled refreshes retry every
60 seconds without stopping Codex. Git authentication rejection invalidates the
cached credential. Tokens are never placed in the remote URL or Codex config.
Before marking a job complete, the runner requires a clean working tree and
verifies that the current commit exists on the matching branch at `origin`.

At EC2 startup, Terraform writes `GIT_AUTHOR_NAME` and `GIT_AUTHOR_EMAIL` into
the software-builder-only systemd environment file. The runner explicitly
passes them to Codex, so ordinary `git commit` commands use the configured
GitHub identity as the author. Repository-local `user.name` and `user.email`
remain `cody-software-builder[bot]`, preserving the bot as the committer and the
GitHub App installation token as the push credential. This split lets Vercel
associate private-organization commits with the connected Pro team member
without exposing that member's GitHub credentials to the builder.

## Vercel publisher boundary

Terraform defines a dedicated Vercel publisher Lambda and IAM role. The
software-builder EC2 role may invoke the function, but only the Lambda may read
the Vercel access token from SSM. The token value is never managed by Terraform
and is not placed in the builder's environment.

Set the following non-secret inputs in `infra/terraform.tfvars` (Terraform does
not load `admin/.env.local`):

```hcl
vercel_team_id = "team_REPLACE_WITH_VERCEL_TEAM_ID"
vercel_access_token_ssm_parameter_name = "/financial-research-agents/vercel/access-token"
```

The parameter-name input is optional when the token uses the default path
`/<project_name>/vercel/access-token`. The Lambda expects an existing SSM
`SecureString`; it reads it with decryption at invocation time. Its IAM policy
grants `ssm:GetParameter` only for that exact path. Parameters encrypted with a
customer-managed KMS key also require an explicit `kms:Decrypt` grant, which is
not configured by default.

The software-builder runtime exposes a no-argument `publish_site` MCP tool. It
requires a clean working tree, derives the current branch and commit, verifies
that exact commit on `origin`, and then uses the function's two invocation
actions. The MCP launcher starts with an empty environment and forwards only
its AWS region, broker function names, trusted job/instance identity, and
repository path. In particular, the database URL and Codex authentication are
not forwarded in the publisher subprocess environment.

Publication creates or validates a Vercel project linked to the job's trusted
GitHub repository, then deploys the exact pushed commit to production:

```json
{
  "action": "publish",
  "job_id": "job_abcd_12345678",
  "orchestrator_instance_id": "i-1234567890abcdef0",
  "branch": "vercel-integration",
  "commit_sha": "0123456789abcdef0123456789abcdef01234567"
}
```

Deployment state is polled with the same trusted commit identity plus the
returned deployment ID:

```json
{
  "action": "status",
  "job_id": "job_abcd_12345678",
  "orchestrator_instance_id": "i-1234567890abcdef0",
  "branch": "vercel-integration",
  "commit_sha": "0123456789abcdef0123456789abcdef01234567",
  "deployment_id": "dpl_REPLACE_WITH_DEPLOYMENT_ID"
}
```

Repository, Vercel team/project, token, and environment-variable fields are
intentionally rejected. Those scopes come from Terraform and the immutable
repository assignment for the active software-builder job. A successful status
response reports the production alias as `public_url` once Vercel assigns it;
the unique `deployment_url` may remain protected under the team's Deployment
Protection settings.

Software-builder Codex currently runs with `danger-full-access` and approval
prompts disabled. This gives its shell commands outbound network access and
write access to `.git`, allowing Codex itself to install dependencies, commit,
and push through the broker-backed Git credential helper. The wrapper accepts a
successful run only when the working tree is clean and the current commit is
present on the matching branch at `origin`.

This mode also lets model-generated commands access anything available to the
software-builder OS user and EC2 role. Keep that instance role tightly scoped;
use a narrower host-side publish tool or trusted wrapper before granting the
role access to sensitive AWS resources.

## Terraform

Install Terraform using the
[official HashiCorp instructions](https://developer.hashicorp.com/terraform/install).
Then initialize and validate the configuration:

```bash
cd infra
terraform fmt -check -recursive .
terraform init -backend=false
terraform validate
```

`terraform init` downloads providers. `terraform validate` checks configuration
and provider schemas. Neither command creates AWS resources.

Reviewing and creating infrastructure are separate, explicit steps:

```bash
terraform plan -out=tfplan
terraform show tfplan
terraform apply tfplan
```

Do not run `apply` until the plan, AWS account, region, permissions, and
estimated cost have been reviewed.

### Proof-of-concept PostgreSQL database

Terraform provisions one publicly reachable, Single-AZ Amazon RDS for
PostgreSQL `db.t4g.micro` instance with 20 GiB of encrypted gp3 storage. It uses
the existing project VPC, its internet gateway and public route table, and two
public subnets in separate Availability Zones. The database security group
deliberately allows TCP port 5432 from `0.0.0.0/0`. This exposure and the lack of
retained backups, deletion protection, and a final snapshot are PoC choices,
not production defaults.

The initial database is `researchagents` and its master username is
`researchadmin`. Terraform generates the password; no credential is stored in
source-controlled configuration. After `terraform apply`, connection fields
are available at these Parameter Store paths, where `<project_name>` is the
`project_name` Terraform variable (by default `financial-research-agents`):

| Connection field | SSM parameter | Type |
| --- | --- | --- |
| Host | `/<project_name>/database/postgresql/host` | `String` |
| Port | `/<project_name>/database/postgresql/port` | `String` |
| Database name | `/<project_name>/database/postgresql/database-name` | `String` |
| Username | `/<project_name>/database/postgresql/username` | `String` |
| Password | `/<project_name>/database/postgresql/password` | `SecureString` |

The Software Builder runtime panel can select an existing managed database or
stage a new database name and optional description. Saving the dialog only
stages details; the main Submit button provisions the database and credentials.
Descriptions are PostgreSQL database comments. With no database selected, the
job receives no database credential; there is no master-credential fallback.
Existing databases without completed managed credentials are shown as
unavailable. They are not automatically converted or modified.

Each new database has two independently generated PostgreSQL login roles:

| Role | Consumer | Permissions |
| --- | --- | --- |
| Owner | Assigned software-builder job | Own database and public schema; create, alter, and drop application tables; read/write rows |
| Application | Assigned Vercel project | CONNECT, public schema USAGE, SELECT/INSERT/UPDATE/DELETE on application tables, and sequence USAGE |

Neither role has superuser, CREATEDB, CREATEROLE, replication, or BYPASSRLS
privileges. Database and public-schema PUBLIC grants are revoked. Default
privileges apply to tables/sequences created by the owner in the public schema;
new owner-created functions do not grant PUBLIC execution. The builder must
complete schema changes before publishing, not in the Vercel build. Custom
schemas or stored-function access need explicit grants from the owner.

The trusted admin server uses the instance master credential only to provision
databases/roles and list databases. Each managed database is recorded under
`/<project_name>/database/postgresql/databases/<database-name>/`:

| Parameter | Type | Contents |
| --- | --- | --- |
| owner | SecureString | JSON with database_name and owner connection url |
| app | SecureString | JSON with database_name and application connection url |
| provisioning | SecureString | Generated role names and passwords retained for resumable setup |
| status | String | provisioning or ready |

A database is selectable only after setup is ready. A PostgreSQL session lock
serializes creation attempts. If SQL or SSM writes fail, submitting the same
name resumes setup with the same passwords. Partial databases/roles are retained
for retry, not deleted. No credentials are returned to the browser.

The credential broker validates the active job, orchestrator instance, and
trusted database assignment before reading its owner secret. The orchestrator
has no direct read access to database parameters. The owner URL is written to a
mode-0600 file outside the repository, injected as DATABASE_URL, and removed
when the runner exits.

At publication time, the Vercel publisher creates or locates the assigned
project, retrieves only the assigned application secret, and upserts a
sensitive production DATABASE_URL before triggering deployment. Environment
upload failures stop publication; retries upsert the same variable. The owner
credential is never uploaded. Preview/development variables are not populated.
Credential rotation is not automated; changing a PostgreSQL password requires
updating its stored secret and republishing/redeploying Vercel.

For the admin server, set `POSTGRESQL_SSM_PARAMETER_PREFIX` to the Terraform
output of the same name and `POSTGRESQL_CA_BUNDLE_PATH` to a local copy of the
[AWS RDS CA bundle](https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem).
These two non-secret settings belong in `admin/.env.local`; database passwords
do not. The admin host must reach RDS on port 5432, and admin connections verify
the server certificate using the bundle.

Generate and review a new Terraform plan after changing this code; old saved
plans do not include the new IAM, broker, publisher, and runner configuration.
Apply that plan and restart the admin server before using managed databases.
No new manually configured environment variables are required beyond the two
admin settings above; Terraform supplies the broker/publisher parameter prefix.
Do not deploy during an active software-builder job.

`terraform output postgresql_ssm_parameter_names` reports the instance
provisioning parameter paths without exposing passwords. The master password
is still present in Terraform state, which must remain protected. Per-database
passwords are generated at Submit time and are not Terraform resources.
SecureString values use the account's standard SSM encryption key. IAM permits
the broker to read only owner/status parameters and the publisher to read only
app/status parameters; the admin manages provisioning records and both secrets.

### Runtime images

Terraform builds two Ubuntu base images. The orchestrator includes Git, Codex,
Playwright and Chromium. The subagent includes Codex, DuckDB and browser tools.
Terraform packages the two runtime directories as content-addressed S3 ZIPs.
Each instance receives only its own artifact key and SHA-256 and verifies it
before execution. Runtime-only edits therefore update the S3 object and launch
configuration without rebuilding any AMI.

Both runtime roles default to `t3.large`, with a maximum of twelve active
subagents per orchestrator. Subagents self-terminate after
1,800 seconds (30 minutes). The AMIs use Ubuntu 24.04 because it is an operating
system supported by Playwright.

Codex is pinned to `codex_cli_version` (currently `0.180.0`). Other install components request
current software releases at image-build time.
An existing AMI does not update its installed dependencies. Orchestrator
workload and subagent image versions are separate so one can be rebuilt without
unnecessarily rebuilding the others. Runtime changes do not change any base
AMI: Terraform uploads immutable runtime ZIPs and pins their keys and SHA-256
hashes in the relevant launch configuration.
The current versions are:

```hcl
codex_cli_version = "0.180.0"
software_builder_orchestrator_image_version = "1.0.5"
agent_image_version = "1.1.7"
```

Increment an image version only when its base recipe, baked dependencies, or
downloader changes. Do not increment an orchestrator or subagent image version
for runner, prompt, documentation, or other runtime-only changes.

The AMI build creates temporary EC2 instances and persistent EBS-backed AMIs,
so it takes longer and costs more than a configuration-only Terraform apply.
Codex is installed but deliberately unauthenticated; API keys or sign-in tokens
must be supplied securely at runtime and must never be baked into an AMI.

## Data Safety

Do not commit Terraform state, plan files, `.tfvars` files, environment files,
credentials, keys, or local AWS configuration. These are excluded by
`.gitignore`. Terraform state can contain sensitive infrastructure values and
should eventually use a secured remote backend with locking.

The S3 audit bucket uses encryption, versioning, and public-access blocking.
Terraform will not delete a non-empty audit bucket, because `force_destroy` is
hardcoded to `false` on the bucket.

### Published website access to project files

Terraform manages the Vercel Team OIDC identity provider and the shared
`vercel-global-memory-reader` role. Set `vercel_team_slug` to the URL slug
(`cody-cs-projects` in this installation), not the `team_...` identifier.
The trust policy admits production deployments from any project in that team.
The role allows `ListBucket`, `GetBucketLocation`, and `GetObject` on the
existing global-memory bucket; it grants no writes, deletes, or access to other
buckets. All admitted websites can read all projects in this bucket.

For a software-builder job with a global-memory project assignment, the
publisher enables Team OIDC and upserts these production environment variables
before starting a deployment:

- `AWS_ROLE_ARN`: the shared read-only role managed by Terraform.
- `AWS_REGION`: the region containing the bucket (explicitly overrides Vercel's
  function-region default).
- `S3_BUCKET`: the global-memory bucket.
- `S3_PREFIX`: `<assigned-project>/`, from the trusted repository assignment.

These values are configuration, not access keys. The website exchanges its
Vercel identity for short-lived credentials at request time. S3_PREFIX guides
application routing; IAM intentionally does not enforce a per-project boundary.
Jobs without an S3 project assignment do not install S3 configuration.
The publisher refuses to start a deployment if the OIDC or environment update
is not confirmed. Repeated publication updates the existing project's settings.

Generated applications should use server-side S3 clients:

```typescript
import 'server-only';
import { S3Client } from '@aws-sdk/client-s3';
import { awsCredentialsProvider } from '@vercel/oidc-aws-credentials-provider';

const s3 = new S3Client({
  region: process.env.AWS_REGION,
  credentials: awsCredentialsProvider({ roleArn: process.env.AWS_ROLE_ARN! }),
});
```

Store full S3 object keys in database metadata, not expiring presigned URLs.
Upload images/text and verify their keys before publication. Server routes can
return the objects directly without S3 CORS configuration. Direct browser
fetches of presigned URLs require appropriate S3 CORS rules; no public bucket
policy or browser AWS credentials are needed. Builder-side uploads retain the
existing project-scoped write credentials and never use the website read role.

Deploy with a reviewed Terraform plan/apply, which creates the provider/role and
updates the publisher Lambda plus software-builder runtime and launch template.
No AMI rebuild or IAM user is required. Existing websites get the environment
configuration on their next publish; their application code must use OIDC.

References: https://vercel.com/docs/oidc/aws and
https://vercel.com/docs/rest-api/projects/update-an-existing-project.

### Software-builder research subagents

Every new software job requires an S3 project. The orchestrator can call
`spawn_agent(task)` and `wait_on_any(agent_ids, timeout_seconds)` to run up to
12 concurrent research agents. Identical task text is idempotent within a job.
Provisioning reservations count toward the limit. Only the orchestrator receives
the application repository, database credentials, and publishing tools.

Each research agent receives a dedicated EC2 IAM role and instance profile. Its
object reads and writes are limited to the actual global-memory bucket at
`<project_name>/<subagent_id>/`, including when it uses IMDS credentials directly.
The only bootstrap read exceptions are its exact runtime ZIP and the Codex auth
parameter. Each role has a managed permissions boundary; the per-agent inline
policy supplies the literal folder restriction. The manager removes roles and
profiles in the EC2 termination-event handler after confirmed VM termination.
Software agents upload
status, a terminal marker, then a termination request to S3. The existing
terminator Lambda validates the job, instance and assigned folder before calling
EC2 termination. Software requests remain within their assigned global-memory
folder under `_runtime/termination/request.json`. The bootstrap timeout and
systemd shutdown hook remain in place. There is no periodic cleanup sweep.

Agents must upload all gathered data as UTF-8 `.json` files in their assigned
S3 folder, using a structure appropriate to the task. The required `description.md`
lists these files and explains their structure. This document must be
nonempty UTF-8, at most 1 MiB, and present in S3. After each Codex exit, the runner
checks this object; an unsuccessful exit or invalid description triggers
`codex exec resume` with the saved thread ID. All attempts share a 30-minute
allocation deadline. Runtime input, status, logs and telemetry live below the
same agent folder in `_runtime/`. Keep that directory reserved for the runtime.
Tool responses include the output URI and description; descriptions over 16,000
characters are explicitly truncated in tool responses, with the full file in S3.
The final integration prompt also bounds description excerpts across all agents.
Store full project/agent object keys when indexing these artifacts in RDS.

After each ordinary turn, the runner reads active subagent reservations. If any
remain, the next turn receives their count, IDs, tasks, statuses and S3 output
locations, without adding REPROMPT. This includes provisioning agents. When none
remain, a configured REPROMPT starts the next ordinary turn. Without REPROMPT,
the runner instead closes delegation and integrates any uncollected results in
one final turn. Active-agent coordination turns still run without REPROMPT.
All turns share the same persistent conversation. End Job atomically blocks
new reservations, interrupts the current turn, drains existing agents, and then
runs the final integration/publication turn. A failed parent cancels its children.
The software monitor displays agent tasks, progress, telemetry and S3 output paths.

Apply the Terraform changes and redeploy the admin app before testing new jobs.
No AMI rebuild or saved-job migration is required. Live validation should include
an own-folder upload, denied sibling-folder access using the VM's IMDS credentials,
a missing-description retry, and End Job while agents are still provisioning.
