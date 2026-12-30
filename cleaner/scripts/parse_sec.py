"""Canonical Unicode code point offsets, end exclusive."""

import io
import json
import re

from bs4 import BeautifulSoup, Comment, NavigableString


def parts(text):
    docs = re.split(r"(?i)<DOCUMENT>", text)
    if len(docs) == 1:
        yield text
    else:
        for doc in docs[1:]:
            if re.search(r"(?i)<TYPE>\s*(?:10-[KQ]|8-K|EX-(?:2|99))(?!\d)", doc):
                body = re.search(r"(?is)<TEXT>(.*?)</TEXT>", doc)
                if body:
                    yield body[1]


def html(text):
    soup = BeautifulSoup(text, "html.parser")
    for tag in list(soup.find_all(True)):
        if tag.attrs is not None and (
            tag.name in ["script", "style", "head", "ix:hidden", "ix:header"]
            or tag.has_attr("hidden")
            or re.search(
                r"(display:none|visibility:hidden)",
                tag.get("style", "").lower().replace(" ", ""),
            )
        ):
            tag.decompose()

    def walk(node):
        if isinstance(node, Comment):
            return
        if isinstance(node, NavigableString):
            yield "inline", str(node), None
        elif node.name == "table":
            rows = [
                [
                    " ".join(cell.get_text(" ", strip=True).split())
                    for cell in row.find_all(["td", "th"], recursive=False)
                ]
                for row in node.find_all("tr")
            ]
            rows = [r for r in rows if r]
            cap = node.caption.get_text(" ", strip=True) if node.caption else ""
            if rows:
                yield (
                    "table",
                    "\n".join([cap] + [" | ".join(r) for r in rows]).strip(),
                    {"caption": cap, "headers": rows[0], "rows": rows[1:]},
                )
        elif re.fullmatch("h[1-6]", node.name):
            yield "heading", node.get_text(" ", strip=True), None
        else:
            boundary = node.name in ("br", "p", "div", "li", "section", "article")
            if boundary:
                yield "break", "", None
            for child in node.children:
                yield from walk(child)
            if boundary:
                yield "break", "", None

    buf = []
    for kind, s, t in [*walk(soup), ("break", "", None)]:
        if kind == "inline":
            buf.append(s)
            continue
        if buf:
            yield "paragraph", "".join(buf), None
        buf = []
        if kind != "break":
            yield kind, s, t


def process(document, context):
    fmt = document["format"]
    data = context["bytes"]
    if fmt == "pdf":
        from pypdf import PdfReader

        units = [
            ("page", page.extract_text(), None)
            for page in PdfReader(io.BytesIO(data)).pages
        ]
        if any(not s.strip() for _, s, _ in units):
            raise ValueError("scan requires OCR")
    else:
        text = data.decode("utf-8-sig")
        if fmt == "json":
            text = json.dumps(json.loads(text), ensure_ascii=False)
        units = (
            (u for part in parts(text) for u in html(part))
            if fmt == "html"
            else [("paragraph", text, None)]
        )
    blocks = []
    heading = []
    pos = 0
    for kind, s, table in units:
        s = s.strip() if table else " ".join(s.split())
        if not s:
            continue
        if kind == "heading":
            heading = [s]
        blocks.append(
            {
                "id": f"b{len(blocks)}",
                "order": len(blocks),
                "kind": kind,
                "heading_path": heading,
                "start": pos,
                "end": pos + len(s),
                "text": s,
                "table": table,
            }
        )
        pos += len(s) + 1
    if not blocks:
        raise ValueError("no readable content")
    yield {
        "id": document["document_id"],
        "document_id": document["document_id"],
        "source": document,
        "parser": "sec-unicode-1",
        "blocks": blocks,
    }
