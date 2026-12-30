import re

from ..contracts import digest

MATCH = re.compile(
    r"\b(?:acquir(?:e[ds]?|ing)|acquisitions?|business combinations?|purchase agreements?|mergers?|consideration transferred)\b",
    re.IGNORECASE,
)
TOKEN = re.compile(r"\S+")


def process(document, context):
    blocks = document["blocks"]
    text = "\n".join(b["text"] for b in blocks)
    tokens = list(TOKEN.finditer(text))
    spans = []
    i = j = 0
    radius = context.get("radius", 200)
    for m in MATCH.finditer(text):
        while tokens[i].end() <= m.start():
            i += 1
        while tokens[j].end() < m.end():
            j += 1
        a = tokens[max(0, i - radius)].start()
        z = tokens[min(len(tokens) - 1, j + radius)].end()
        hit = {"keyword": m[0], "start": m.start(), "end": m.end()}
        if spans and a <= spans[-1][1]:
            spans[-1][1] = z
            spans[-1][2].append(hit)
        else:
            spans.append([a, z, [hit]])
    for a, z, hits in spans:
        selected = [b for b in blocks if b["end"] > a and b["start"] < z]
        # Retain whole table rows, including adjacent summaries.
        for b in blocks[selected[-1]["order"] + 1 :]:
            if not b["table"]:
                break
            selected.append(b)
        pieces = []
        for b in selected:
            if b["table"]:
                t = b["table"]
                header = t["caption"] + "\n" + " | ".join(t["headers"])
                lines = [header] + [" | ".join(r) for r in t["rows"]]
                chunk = lines[0]
                for line in lines[1:]:
                    if len(chunk) + len(line) > 5000:
                        pieces.append((b["id"], chunk))
                        chunk = header
                    chunk += "\n" + line
                pieces.append((b["id"], chunk))
            else:
                pieces.append((b["id"], text[max(a, b["start"]) : min(z, b["end"])]))
        batches = [[]]
        for piece in pieces:
            if (
                batches[-1]
                and sum(len(p[1]) for p in batches[-1]) + len(piece[1]) > 10000
            ):
                batches.append([])
            batches[-1].append(piece)
        for n, batch in enumerate(batches):
            passage = "\n".join(f"[{k}] {s}" for k, s in batch)
            rev = context["revision"]
            yield {
                "id": digest([rev, document["id"], a, z, n, passage]),
                "document_id": document["id"],
                "parsed_revision": rev,
                "retrieval": "whitespace-v1",
                "radius": radius,
                "start": a,
                "end": z,
                "matches": hits,
                "block_ids": [k for k, _ in batch],
                "tables": [
                    b["id"] for b in selected if b["table"] and b["id"] in dict(batch)
                ],
                "text": passage,
                "tokens": len(TOKEN.findall(passage)),
            }
