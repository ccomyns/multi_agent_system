from pathlib import Path

from .contracts import digest
from .scripts import (
    extract_acquisitions,
    find_acquisition_passages,
    parse_sec,
    validate_acquisitions,
)

FIXTURES = Path(__file__).with_name("fixtures")


def documents():
    for p in sorted(FIXTURES.glob("*.htm")):
        data = p.read_bytes()
        yield (
            {
                "document_id": p.stem,
                "key": p.name,
                "version": digest(data),
                "url": p.name,
                "format": "html",
                "size": len(data),
                "expanded": len(data),
                "ingested": "2025-12-01",
                "metadata": {},
                "sha256": digest(data),
            },
            data,
        )


def run():
    rows = []
    for doc, data in documents():
        for parsed in parse_sec.process(doc, {"bytes": data}):
            for c in find_acquisition_passages.process(parsed, {"revision": 1}):
                req = next(
                    extract_acquisitions.process(
                        c, {"profile": {"revision": "fake", "output": 1024}}
                    )
                )
                rows.extend(
                    validate_acquisitions.process(
                        {
                            "candidate_id": c["id"],
                            "result": extract_acquisitions.recorded(req),
                        },
                        {"candidate": c},
                    )
                )
    return list(validate_acquisitions.reduce_events(rows))


if __name__ == "__main__":
    result = run()
    assert len(result) == 1 and result[0]["review"] == "accepted"
    print(
        result[0]["target"],
        result[0]["closed"],
        result[0]["ownership"],
        result[0]["cash_paid"],
        result[0]["net_consideration"],
    )
