import type { RunInstancesCommandInput } from "@aws-sdk/client-ec2";

export function videoLaunch(
  id: string,
  launchTemplate: string | undefined,
): RunInstancesCommandInput {
  if (!launchTemplate) throw Error("Missing VIDEOGRAPHER_LAUNCH_TEMPLATE_ID");
  const Tags = [
    { Key: "JobId", Value: id },
    { Key: "Role", Value: "orchestrator" },
    { Key: "TypeOfJob", Value: "videographer" },
    { Key: "Workload", Value: "videographer" },
  ];
  return {
    ClientToken: id,
    MinCount: 1,
    MaxCount: 1,
    LaunchTemplate: {
      LaunchTemplateId: launchTemplate,
      Version: "$Default",
    },
    TagSpecifications: [
      { ResourceType: "instance", Tags },
      { ResourceType: "volume", Tags },
    ],
  };
}
