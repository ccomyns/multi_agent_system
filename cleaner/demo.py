from pathlib import Path
from tempfile import TemporaryDirectory

from .control import tick, workflow
from .fixture import documents
from .service import LOCAL, Cleaner
from .storage import Disk
from .testdb import temporary_database


def seed(service):
    job = service.job("fixture", "sec", "demo", "acquisitions", LOCAL)
    items = []
    for doc, data in documents():
        doc.update(service.store.put("raw/" + doc["key"], data))
        items.append(doc)
    service.register_source(job, "raw/sec-filings", items)
    return job


def run():
    with temporary_database() as uri, TemporaryDirectory() as d:
        c = Cleaner(uri, Disk(Path(d)))
        try:
            with c.db() as db:
                db.execute(Path(__file__).with_name("001_cleaner.sql").read_text())
            job = seed(c)
            workflow(c, job, "demo", "raw/sec-filings")
            for _ in range(20):
                tick(c)
                status = workflow(c, job, "demo")
                print(status["stage"], status["state"], status.get("error") or "")
                if status["done"]:
                    break
            assert status["state"] == "SUCCEEDED" and status["done"]
            (row,) = c.inspect(job, status["output"])["sample"]
            assert (
                row["target"],
                row["closed"],
                row["ownership"],
                row["cash_paid"],
                row["net_consideration"],
                row["amount"],
                row["review"],
            ) == ("Recipe", "2025-04-14", 69.64, 58800000, 87600000, None, "accepted")
            print("Recipe · 2025-04-14 · 69.64% · USD 58.8M cash · USD 87.6M net")
        finally:
            c.pool.close()


if __name__ == "__main__":
    run()
