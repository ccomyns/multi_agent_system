# Videographer

Open **Agents → Videographer** at `/videos`. Templates select an illustrated lecture, motion graphics, or short documentary. **New Video** accepts a brief and duration from 15 seconds to three minutes. Submitting a prompt starts a billable EC2 and Codex job. Keep this dashboard behind trusted access. Only trusted operators should submit prompts.

## Deployment

Review the Terraform plan in `infra` before applying. The definition in `videos.tf` uses the existing orchestrator AMI, network, shared jobs table and Codex SecureString. The shared workspace contains a digest-addressed runtime zip. The video library uses its own private, versioned S3 bucket and DynamoDB table. The launch template tracks its latest Terraform-managed version through the default version.

After deployment, run `terraform -chdir=infra output -json videographer_admin_environment` from the repository root. Set those three values in the dashboard server environment alongside the existing region, job launcher credentials and jobs table. Restart the dashboard. Without these values the library and templates remain browsable and submission is disabled.

## Voice narration

New videos default to ElevenLabs v4 Turbo with the stock voice JBFqnCBsd6RMkjVDRZzb. Disable Voice narration to avoid sending captions or spending speech credits. Provision a SecureString at /<project_name>/videographer/elevenlabs-api-key with Text to Speech access. The worker reads this parameter at runtime. Keep its value out of Terraform, browser configuration and Codex prompts. To rotate it, update the AWS parameter directly.

Each validated cue is sent once to ElevenLabs. A failed job may have already consumed credits. The worker measures each decoded clip at 48 kHz and writes WebVTT from its actual placement. If speech runs long, FFmpeg slows the corresponding visuals and shifts later cues, retaining the planned pauses. The library shows the extended duration rounded up to whole seconds. The worker keeps the original render and captions separate until the narrated MP4 passes verification. Speech provider or mixing failures publish the captioned version with a warning in the run history. Source footage remains muted.

## Worker lifecycle

1. The dashboard reserves ACTIVE_JOB and the prompt record atomically. A concurrent agent blocks generation. The instance receives its job ID through tags.
2. The bootstrap verifies the downloaded zip against the template digest. The runner installs FFmpeg and yt-dlp, reads the prompt from DynamoDB, installs the Videographer skill and starts Codex under the unprivileged multi-agent account. The sandbox has network access for sources and packages. The service denies access to the EC2 metadata IPv4 address. Treat the worker as trusted with the shared Codex session.
3. Codex drafts a storyboard and renders locally. Manim, HyperFrames and Motion Canvas are installed on demand. The built-in HTML capture tool uses Playwright. The optional clip helper checks explicit CC BY metadata and requests video-only streams. Uploader authority and credit accuracy still require review.
4. FFmpeg checks and normalizes the movie to a 720p H.264 MP4 with optional voiceover, separate WebVTT captions and a poster. The worker can request two corrections. It verifies uploads under `videos/<job-id>/` before committing the catalog row, marking completion and releasing its slot in a single transaction. A failed upload may leave uncatalogued objects. The player supports byte ranges and separate caption downloads.
5. The runner has a 60-minute budget. Shutdown is scheduled after 70 minutes as a safeguard and instance shutdown terminates the VM. Reopening the library or progress URL reconciles failed launches and stopped instances. Check cloud-init output on the worker while it is running for bootstrap failures.

## Offline checks

Run the following from the repository root with dashboard dependencies, Python with boto3, FFmpeg and ffprobe installed. These tests mock cloud operations and Codex. They do not launch EC2, query YouTube or verify live model authentication.

```sh
(cd admin && node --test tests/*.test.mjs && npm run typecheck)
python3 -m unittest infra.tests.test_videographer
terraform -chdir=infra validate
```

## Launch permission check

After deployment, from `admin` with Node 24, run `node --env-file=.env.local scripts/check-video-launch.mjs`. This compares the default and latest template versions, then submits the dashboard launch parameters with `DryRun: true`. Only the EC2 DryRunOperation response counts as success. The check never reserves a job slot and cannot validate the worker's boot sequence or Codex credentials.

## Editing a published video

Choose Edit beside Download to open that version's conversation. Enter sends an edit and Shift+Enter adds a line. Sending starts a new EC2 job with the selected version's settings. The library shows the latest published cut for each video. Earlier cuts remain available in the conversation through each revision’s parent_id. Edit opens the latest completed cut. Each send launches a fresh worker under the shared job lock. The publication transaction links the parent to the new version. Only successful edits advance the sequence. S3 stores film.mp4, film_1.mp4, film_2.mp4 and so on in separate job folders. Downloads use the original video title with the same suffix.

The worker loads the selected MP4, WebVTT and credits from S3 and the preceding prompts from DynamoDB. It edits the rendered footage. Original project layers are unavailable. For visual changes with unchanged timing, the worker can copy the existing narration and captions. Revised scripts and timing can incur new speech charges.
