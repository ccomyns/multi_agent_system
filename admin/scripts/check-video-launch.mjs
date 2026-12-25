import {
  EC2Client,
  RunInstancesCommand,
  DescribeLaunchTemplatesCommand,
} from "@aws-sdk/client-ec2";
import { awsClientOptions } from "../lib/aws.ts";
import { videoLaunch } from "../lib/video-launch.ts";

const template = process.env.VIDEOGRAPHER_LAUNCH_TEMPLATE_ID;
const input = videoLaunch(crypto.randomUUID(), template);
const client = new EC2Client(awsClientOptions());
const result = await client.send(
  new DescribeLaunchTemplatesCommand({ LaunchTemplateIds: [template] }),
);
const current = result.LaunchTemplates?.[0];
if (
  !current?.DefaultVersionNumber ||
  current.DefaultVersionNumber !== current.LatestVersionNumber
)
  throw Error(
    "Videographer launch template is missing or its default is stale",
  );

try {
  await client.send(new RunInstancesCommand({ ...input, DryRun: true }));
  throw Error("EC2 did not confirm a dry run");
} catch (error) {
  if (error.name !== "DryRunOperation") throw error;
  console.log(
    "EC2 authorized the dry run with default version",
    current.DefaultVersionNumber,
  );
}
