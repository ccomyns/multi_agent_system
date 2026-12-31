"""Short-lived, egress-only EC2 machines and single-object S3 capabilities."""

import base64
import hashlib
import io
import json
import os
import re
import zipfile
from datetime import UTC, datetime, timedelta
from pathlib import Path

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError

ROOT = Path(__file__).resolve().parents[2]
DIR = ROOT / "tmp" / "cleaner-cloud"
PKG = Path(__file__).resolve().parent
RUN = os.environ["PILOT_ID"]
assert re.fullmatch(r"sec-[a-z0-9]{8,24}", RUN)
BASE = "data-cleaner/jobs/" + RUN + "/"
BUCKET = os.environ["SHARED_DATA_BUCKET"]
S = boto3.Session(profile_name="research-admin", region_name="us-east-1")
s3 = S.client("s3", config=Config(signature_version="s3v4"))
iam = S.client("iam")
ec2 = S.client("ec2")
ROLE = "cleaner-" + RUN
PARAM = os.environ["CODEX_AUTH_PARAMETER"]
ACCOUNT = os.environ["PILOT_ACCOUNT"]


def put(key, data):
    h = hashlib.sha256(data).digest()
    try:
        res = s3.put_object(
            Bucket=BUCKET,
            Key=BASE + key,
            Body=data,
            IfNoneMatch="*",
            ChecksumSHA256=base64.b64encode(h).decode(),
        )
        assert res["VersionId"]
    except ClientError as exc:
        if (
            exc.response["ResponseMetadata"]["HTTPStatusCode"] != 412
            or get(key) != data
        ):
            raise


def get(key):
    try:
        return s3.get_object(Bucket=BUCKET, Key=BASE + key)["Body"].read()
    except s3.exceptions.NoSuchKey:
        return None


def info(key):
    data = get(key)
    return json.loads(data) if data else None


def link(key, write=False, ttl=2700):
    args = {"Bucket": BUCKET, "Key": BASE + key}
    if write:
        args["IfNoneMatch"] = "*"
    else:
        try:
            args["VersionId"] = s3.head_object(**args)["VersionId"]
        except ClientError as e:
            if e.response["ResponseMetadata"]["HTTPStatusCode"] != 404:
                raise
    return s3.generate_presigned_url(
        "put_object" if write else "get_object", Params=args, ExpiresIn=ttl
    )


def bundle(name, config, files):
    data = io.BytesIO()
    with zipfile.ZipFile(data, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("config.json", json.dumps(config))
        for src, dest in files:
            z.write(src, dest)
    raw = data.getvalue()
    key = "boot/" + name + ".zip"
    put(key, raw)
    return link(key, ttl=900), hashlib.sha256(raw).hexdigest()


def profile():
    assert S.client("sts").get_caller_identity()["Account"] == ACCOUNT
    assert BUCKET.endswith(os.environ["PILOT_BUCKET_SUFFIX"])
    assert s3.get_bucket_versioning(Bucket=BUCKET)["Status"] == "Enabled"
    assert not ec2.describe_security_groups(GroupIds=[os.environ["PILOT_SG"]])[
        "SecurityGroups"
    ][0]["IpPermissions"]
    trust = {
        "Version": "2012-10-17",
        "Statement": [
            {
                "Effect": "Allow",
                "Principal": {"Service": "ec2.amazonaws.com"},
                "Action": "sts:AssumeRole",
            }
        ],
    }
    expires = (datetime.now(UTC) + timedelta(minutes=45)).isoformat()
    policy = {
        "Version": "2012-10-17",
        "Statement": [
            {
                "Effect": "Allow",
                "Action": "ssm:GetParameter",
                "Resource": f"arn:aws:ssm:us-east-1:{ACCOUNT}:parameter{PARAM}",
                "Condition": {"DateLessThan": {"aws:CurrentTime": expires}},
            }
        ],
    }
    iam.create_role(
        RoleName=ROLE,
        AssumeRolePolicyDocument=json.dumps(trust),
        Tags=[{"Key": "CleanerPilot", "Value": RUN}],
    )
    iam.put_role_policy(
        RoleName=ROLE, PolicyName="CodexOnly", PolicyDocument=json.dumps(policy)
    )
    iam.create_instance_profile(InstanceProfileName=ROLE)
    iam.add_role_to_instance_profile(InstanceProfileName=ROLE, RoleName=ROLE)


def release():
    tags = iam.list_role_tags(RoleName=ROLE)["Tags"]
    assert {"Key": "CleanerPilot", "Value": RUN} in tags
    iam.remove_role_from_instance_profile(InstanceProfileName=ROLE, RoleName=ROLE)
    iam.delete_instance_profile(InstanceProfileName=ROLE)
    iam.delete_role_policy(RoleName=ROLE, PolicyName="CodexOnly")
    iam.delete_role(RoleName=ROLE)


def launch(name, url, checksum, script, minutes, coordinator=False):
    cfg = {"IamInstanceProfile": {"Name": ROLE}} if coordinator else {}
    bootstrap = f"""#!/bin/bash
set -euo pipefail
umask 077
shutdown -P +{minutes}
trap 'shutdown -P now' EXIT
step=bundle
report_error() {{
  printf '{{"step":"%s"}}' "$step" | curl -fsS -X PUT -H 'If-None-Match: *' --data-binary @- '{link(name + "/startup_error.json", True)}' || true
}}
trap report_error ERR
mkdir -p /opt/pilot
cd /opt/pilot
curl --silent --fail --retry 3 '{url}' -o boot.zip
echo '{checksum}  boot.zip' | sha256sum -c -
python3 -m zipfile -e boot.zip .
step=worker
{script}
"""
    r = ec2.run_instances(
        ImageId=os.environ["PILOT_AGENT_AMI" if coordinator else "PILOT_WORKER_AMI"],
        InstanceType="t3.medium" if coordinator else "c6i.xlarge",
        MinCount=1,
        MaxCount=1,
        SecurityGroupIds=[os.environ["PILOT_SG"]],
        SubnetId=os.environ["PILOT_SUBNET"],
        InstanceInitiatedShutdownBehavior="terminate",
        ClientToken=RUN + "-" + name,
        MetadataOptions={
            "HttpEndpoint": "enabled",
            "HttpTokens": "required",
            "HttpPutResponseHopLimit": 1,
        },
        BlockDeviceMappings=[
            {
                "DeviceName": "/dev/sda1",
                "Ebs": {
                    "VolumeType": "gp3",
                    "VolumeSize": 24,
                    "Encrypted": True,
                    "DeleteOnTermination": True,
                },
            }
        ],
        TagSpecifications=[
            {
                "ResourceType": "instance",
                "Tags": [
                    {"Key": "Name", "Value": RUN + "-" + name},
                    {"Key": "CleanerPilot", "Value": RUN},
                ],
            }
        ],
        UserData=bootstrap,
        **cfg,
    )
    iid = r["Instances"][0]["InstanceId"]
    print(name, iid, flush=True)
    return iid


def instances():
    r = ec2.describe_instances(Filters=[{"Name": "tag:CleanerPilot", "Values": [RUN]}])
    return {
        i["InstanceId"]: i["State"]["Name"]
        for group in r["Reservations"]
        for i in group["Instances"]
    }


def coordinator():
    name = "agent-dispatch"
    cfg = {
        k: link("agent/" + k + ".json", True, 2100)
        for k in [
            "ready",
            "cpu",
            "inference",
            "cpu_report",
            "inference_report",
            "boot_error",
        ]
    }
    cfg["cpu_result"] = link("cpu_result.json", ttl=2100)
    url, sha = bundle(name, cfg, [(PKG / "coordinator.py", "coordinator.py")])
    script = f"""
step=download
umask 022
curl -fsSL --retry 3 https://registry.npmjs.org/@openai/codex/-/codex-0.180.0-linux-x64.tgz -o codex.tgz
step=integrity
echo '27834356eb39a264c22bea2737e6bc28551c5e63f675d737141fc53e292b1907c8539789c8c67fe60bb96efa78f7ef696dbbf1d98c0ee950ccaa64fe6ab73242  codex.tgz' | sha512sum -c -
step=install
mkdir -p /usr/local/lib/cleaner-codex
tar -xzf codex.tgz -C /usr/local/lib/cleaner-codex --strip-components=3 package/vendor/x86_64-unknown-linux-musl
export PATH=/usr/local/lib/cleaner-codex/bin:/usr/local/lib/cleaner-codex/codex-path:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
step=version
test "$(codex --version)" = "codex-cli 0.180.0"
umask 077
step=subscription
mkdir -p /opt/pilot/home/codex /opt/pilot/work
/opt/multi-agent/venv/bin/python - <<'END'
import boto3, json, os, time, pathlib
from urllib.request import Request,urlopen
for _ in range(20):
    try:
        v=boto3.client('ssm',region_name='us-east-1').get_parameter(Name='{PARAM}',WithDecryption=True)['Parameter']['Value']
        auth=json.loads(v)
        if auth.get('OPENAI_API_KEY') or not auth.get('tokens',{{}}).get('access_token'):
            raise ValueError('ChatGPT subscription credentials required')
        pathlib.Path('home/codex/auth.json').write_text(v)
        break
    except Exception:
        time.sleep(3)
else:
    urlopen(Request(json.load(open('config.json'))['boot_error'],data=b'{{"step":"auth"}}',method='PUT',headers={{'If-None-Match':'*'}}))
    raise SystemExit(1)
END
step=agent
chown -R multi-agent:multi-agent /opt/pilot
cd /opt/pilot/work
runuser -u multi-agent -- env -i PATH="$PATH" HOME=/opt/pilot/home CODEX_HOME=/opt/pilot/home/codex AWS_EC2_METADATA_DISABLED=true /opt/multi-agent/venv/bin/python /opt/pilot/coordinator.py >/opt/pilot/log 2>&1
"""
    return launch(name, url, sha, script, 30, True)
