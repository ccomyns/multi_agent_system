"""One-time preview backfill. Run from the repo with AWS_PROFILE, NODE_PATH and boto3.
Pass the jobs table, workspace bucket and a private staging directory. Review local
images first, then repeat with --upload. This file can be deleted afterwards.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
import os
from pathlib import Path
import re
import subprocess
import boto3

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("table")
parser.add_argument("bucket")
parser.add_argument("directory", type=Path)
parser.add_argument("--upload", action="store_true")
args = parser.parse_args()
args.directory.mkdir(mode=0o700, parents=True, exist_ok=True)
capture = Path(__file__).resolve().parents[2] / "infra/runtime/orch_software_builder/bin/website-preview.cjs"
db = boto3.client("dynamodb")
s3 = boto3.client("s3")
# Verified against the project's production aliases. The recorded team URL requires sign-in.
aliases = {
    "https://property-management-d3782203-cody-cs-projects.vercel.app": "https://property-management-d3782203.vercel.app",
}
sites = {}
for page in db.get_paginator("scan").paginate(
    TableName=args.table, ProjectionExpression="job_id,published_website",
    FilterExpression="type_of_job = :builder AND #s = :done AND attribute_exists(published_website)",
    ExpressionAttributeNames={"#s": "status"},
    ExpressionAttributeValues={":builder": {"S": "software_builder"}, ":done": {"S": "completed"}},
):
    for row in page["Items"]:
        site = {k: v["S"] for k, v in row["published_website"]["M"].items() if "S" in v}
        entry = (site["published_at"], row["job_id"]["S"], site["url"])
        project = site["project_id"]
        if project not in sites or entry > sites[project]:
            sites[project] = entry


def process(entry):
    _, job, url = entry
    url = aliases.get(url, url)
    if not re.fullmatch(r"job_[a-z0-9]{4,12}_[0-9a-f]{8}", job):
        raise ValueError("Unexpected job ID")
    image = args.directory / (job + ".jpg")
    if args.upload:
        data = image.read_bytes()
        if not data.startswith(b"\xff\xd8") or not 1000 < len(data) < 2_000_000:
            raise ValueError("Invalid image for " + job)
        try:
            s3.put_object(Bucket=args.bucket, Key=f"jobs/{job}/orchestrator/preview.jpg",
                          Body=data, Metadata={"website": url}, ContentType="image/jpeg", ServerSideEncryption="AES256", IfNoneMatch="*")
        except s3.exceptions.ClientError as exc:
            if exc.response["ResponseMetadata"]["HTTPStatusCode"] != 412:
                raise
    elif not image.exists():
        result = subprocess.run(["node", str(capture), url], capture_output=True, timeout=35,
                                env={k: os.environ[k] for k in ("PATH", "HOME", "NODE_PATH", "TMPDIR") if k in os.environ})
        if result.returncode:
            print(job, url, result.stderr.decode()[:160], flush=True)
            return False
        image.write_bytes(result.stdout)
    print(job, url, image.stat().st_size, flush=True)
    return True


with ThreadPoolExecutor(max_workers=3) as pool:
    count = sum(pool.map(process, sites.values()))
print(f"{count}/{len(sites)} previews")
raise SystemExit(int(count != len(sites)))
