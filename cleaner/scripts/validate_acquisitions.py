import re

from ..contracts import Response, digest


def normalize(s):
    return re.sub(r"[^\w]", "", (s or "").casefold())


def evidence_issues(f, c):
    # Conservative checks. A numeric match is necessary but not conclusive.
    pieces = re.split(r"(?m)^\[(b[0-9]+)\] ", c["text"])
    cited = "\n".join(
        text for block, text in zip(pieces[1::2], pieces[2::2]) if block in f.evidence
    )
    issues = []
    for name in (f.target, f.acquirer):
        if name and normalize(name) not in normalize(cited):
            issues.append("unverified entity")
    if f.amount is not None and (
        not f.amount_basis or re.search("net|aggregate", f.amount_basis, re.IGNORECASE)
    ):
        issues.append("ambiguous headline basis")
    for field in ("cash_paid", "net_consideration", "amount", "ownership"):
        value = getattr(f, field)
        if value is None:
            continue
        found = False
        for line in cited.splitlines():
            if re.search(
                r"all acquisitions|aggregate|combined|total acquisitions",
                line,
                re.IGNORECASE,
            ):
                continue
            if "|" in line and f.target and normalize(f.target) not in normalize(line):
                continue
            for n in re.findall(r"(?<![\w.])\d+(?:\.\d+)?", line.replace(",", "")):
                scales = [1]
                if field != "ownership":
                    for word, scale in (
                        ("thousand", 1e3),
                        ("million", 1e6),
                        ("billion", 1e9),
                    ):
                        if word in cited.lower():
                            scales.append(scale)
                if any(abs(float(n) * k - value) < 1e-6 for k in scales):
                    found = True
        if not found:
            issues.append("unsupported " + field)
    if f.signed and f.closed and f.signed > f.closed:
        issues.append("date order")
    return issues


def process(document, context):
    c = context["candidate"]
    if document["candidate_id"] != c["id"] or document.get("error"):
        raise ValueError("incomplete extraction")
    for index, f in enumerate(Response.model_validate(document["result"]).events):
        item = f.model_dump(mode="json")
        if set(f.evidence) - set(c["block_ids"]):
            raise ValueError("invalid evidence")
        key = [normalize(f.acquirer), normalize(f.target)]
        if not all(key):
            key.append(c["id"] + str(index))
        item.update(
            group=key,
            issues=evidence_issues(f, c),
            evidence=[
                {
                    "document_id": c["document_id"],
                    "candidate_id": c["id"],
                    "blocks": f.evidence,
                    "parsed_revision": c["parsed_revision"],
                }
            ],
        )
        yield item


def reduce_events(rows):
    groups = {}
    for row in rows:
        groups.setdefault(tuple(row["group"]), []).append(row)
    for key, records in sorted(groups.items()):
        dates = {r["closed"] for r in records if r["closed"]}
        refs = {r["deal_reference"] for r in records if r["deal_reference"]}
        uncertain = len(key) > 2 or len(dates) > 1 or len(refs) > 1
        conflicts = {}
        best = max(records, key=lambda r: r["status"] == "closed").copy()
        for field in (
            "amount",
            "currency",
            "amount_basis",
            "ownership",
            "cash_paid",
            "net_consideration",
            "closed",
            "signed",
            "deal_reference",
        ):
            values = {r[field] for r in records if r[field] is not None}
            if len(values) > 1:
                conflicts[field] = sorted(values)
                best[field] = None
            elif values:
                best[field] = next(iter(values))
        states = {r["status"] for r in records}
        if (
            "closed" not in states
            or states - {"closed", "signed"}
            or any(r["issues"] for r in records)
        ):
            uncertain = True
        best.update(
            id=digest([key, sorted(dates), sorted(refs)]),
            evidence=[e for r in records for e in r["evidence"]],
            sources=records,
            conflicts=conflicts,
            review="review"
            if uncertain or conflicts or not best["closed"]
            else "accepted",
        )
        yield best
