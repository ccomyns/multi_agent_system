# Slide Builder

The admin app starts one on-demand EC2 instance per **Generate deck** request. A software job and a slide job share the DynamoDB ACTIVE_JOB lock. The separate slide instance profile uses the existing orchestrator image, Codex SSM parameter and public subnet. It has no GitHub, database or Vercel broker permissions. Keep the admin server behind access control. Its POST endpoint can incur AWS and model charges.

## Deployment

1. Place both reference PNGs in the local slide_templates/engineering directory at the repository root. Terraform packages those files into the private runtime ZIP alongside the shared renderer from admin/app/slides. Keep the same pair available when replanning. Source images are local and the saved plan contains their contents.
2. From infra, validate and review a fresh Terraform plan. Apply only the changes you intend. The default worker time limit is 60 minutes with an independent shutdown scheduled ten minutes later. Instance shutdown terminates the VM.
3. Run terraform output -json slide_builder_admin_environment. Set SLIDE_DECKS_TABLE_NAME, SLIDE_DECKS_BUCKET_NAME and SLIDE_BUILDER_LAUNCH_TEMPLATE_ID in the server environment alongside JOBS_TABLE_NAME and the existing admin AWS credentials. Restart the Next.js server. The default launch template version tracks runtime updates.
4. Choose New Deck, enter a brief and optionally choose a theme and Engineering. Send starts a billable job. Open local draft uses browser storage without launching a VM. The example slides remain editable in Template Library.

## Contract and troubleshooting

The selected palette and author travel with the job. Orbit is the default. Only Engineering attaches both reference images to Codex and includes engineering.md. The worker uses Codex CLI, local Python, web search, and Playwright. No secondary research instances are launched. The agent generates deck.json and assets in its workspace. It can run node /opt/slides/render.cjs to inspect slide PNGs. Input SVGs are rasterized in Chromium. The trusted runner validates all slides again, allows three correction attempts, and verifies S3 writes before atomically creating the deck record, finishing the job, and deleting its own lock. The agent may inspect the screenshots during generation. Final automatic checks cover the schema, image decoding, file sizes and text overflow, not factual accuracy or aesthetic quality.

Checkpoints contain the JSON draft, not graphics, and do not automatically resume a terminated job. The library polls the generated deck index and links active jobs to /slides/generated/<id>. For a stopped instance, opening this job page reconciles the job and lock. Inspect /var/log/cloud-init-output.log while the VM is running for bootstrap failures. The S3 bucket retains object versions. Manual edits create a fresh JSON version and reuse the original generated assets and preview thumbnail. Browser drafts and custom template definitions remain local.

To run the renderer locally, unpack the Terraform ZIP in a separate directory, run npm ci --ignore-scripts there and make Playwright with Chromium available to Node. From an empty workspace containing theme.json, run node /path/to/render.cjs --sample. Copy example-deck.json to deck.json, edit the contents, then run the same command without --sample. The Chrome channel can be selected with CHROME_CHANNEL=chrome.
