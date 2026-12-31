"""Persistent, loopback-only development broker for the prepared SEC pilot."""

import json
import os
import re
from datetime import UTC, datetime
from pathlib import Path

from pgserver import get_server

from .contracts import digest
from .preview import serve
from .service import LOCAL, Cleaner
from .storage import Disk

ROOT = Path(__file__).resolve().parents[1] / "tmp"
SOURCE = "raw/sec-pilot"


def register(service, folder, *, external=False):
    pilot = json.loads((folder / "pilot.json").read_text())
    report = json.loads((folder / "processing-report.json").read_text())
    hashes = {r["accession"]: r["sha256"] for r in report if not r.get("error")}
    if len(pilot) != 100 or len({r["accession"] for r in pilot}) != 100:
        raise ValueError("SEC Test needs 100 unique filings")
    items = []
    for row in pilot:
        accession = row["accession"]
        if not re.fullmatch(r"\d{10}-\d{2}-\d{6}", accession):
            raise ValueError("Invalid accession")
        source = folder / "processing" / (accession + ".txt")
        data = source.read_bytes()
        if digest(data) != hashes.get(accession) or not 0 < len(data) <= 16 * 1024**2:
            raise ValueError(f"Invalid processing copy for {accession}")
        ref = service.store.put(f"{SOURCE}/{accession}/{hashes[accession]}.txt", data)
        items.append(
            dict(
                **ref,
                document_id=accession,
                format="html",
                expanded=len(data),
                url="https://www.sec.gov/Archives/" + row["file"],
                ingested=datetime.fromtimestamp(
                    source.stat().st_mtime, UTC
                ).isoformat(),
                metadata={
                    "form": row["form"],
                    "filing_date": row["date"],
                    "ciks": row["ciks"],
                },
            )
        )
    with service.db() as db:
        job = db.execute(
            "select id from cleaning_jobs where project='sec-test'"
        ).fetchone()
        if job:
            existing = db.execute(
                """select manifest from aliases a join dataset_revisions r on r.id=a.revision
                   where a.job=%s and a.name=%s""",
                (job["id"], SOURCE),
            ).fetchone()
            if existing and service.load(existing["manifest"])["files"] == items:
                return job["id"]
    job_id = (
        job["id"]
        if job
        else service.job(
            "local",
            "sec-test",
            "operator",
            "SEC acquisition review",
            dict(LOCAL, sec_test=True, external_inference=external, paid=external),
        )
    )
    service.register_source(job_id, SOURCE, items, public_sec=True)
    return job_id


def main():
    os.umask(0o077)
    external = os.getenv("CLEANER_OPENROUTER") == "1"
    root = ROOT / ("cleaner-sec-test-openrouter" if external else "cleaner-sec-test")
    root.mkdir(parents=True, exist_ok=True)
    with get_server(root / "postgres", cleanup_mode="stop") as postgres:
        service = Cleaner(postgres.get_uri(), Disk(root / "objects"))
        try:
            with service.db() as db:
                if not db.execute(
                    "select to_regnamespace('cleaner') as schema"
                ).fetchone()["schema"]:
                    db.execute(Path(__file__).with_name("001_cleaner.sql").read_text())
            inference = None
            if external:
                import boto3

                from .control import InferencePool
                from .openrouter import OpenRouter

                ssm = boto3.Session(
                    profile_name="research-admin", region_name="us-east-1"
                ).client("ssm")
                inference = InferencePool(OpenRouter.from_ssm(ssm))
            try:
                job = register(service, ROOT / "sec-ingest", external=external)
                serve(
                    service, job, os.environ["CLEANER_TOKEN"], 8675, inference=inference
                )
            finally:
                if inference:
                    inference.close()
        finally:
            service.pool.close()


if __name__ == "__main__":
    main()
