"""Words out of the files a person puts in (txt, md, pdf, docx), and result documents back out (md, docx)."""

import csv
import io
import re
from pathlib import Path

SUFFIXES = (".txt", ".md", ".pdf", ".docx", ".csv", ".py", ".js", ".ts", ".tsx", ".jsx", ".java", ".c", ".h", ".cpp", ".cs", ".go",
            ".rs", ".rb", ".php", ".kt", ".swift", ".sql", ".sh", ".ps1", ".html", ".css", ".json", ".yaml", ".yml", ".toml")
MAX_BYTES = 20 * 1024 * 1024


class Unreadable(Exception):
    """No words could be taken out. The message is shown to the person as it is."""


def extract_text(path: Path) -> str:
    suffix = path.suffix.lower()
    try:
        if suffix == ".pdf":
            from pypdf import PdfReader

            text = "\n".join(page.extract_text() or "" for page in PdfReader(path).pages)
        elif suffix == ".docx":
            from docx import Document

            doc = Document(str(path))
            rows = [" | ".join(c.text for c in r.cells) for t in doc.tables for r in t.rows]
            text = "\n".join([p.text for p in doc.paragraphs] + rows)
        else:
            raw = path.read_bytes()
            if b"\x00" in raw:  # a picture or other binary file, not words
                raise ValueError("binary")
            try:
                text = raw.decode("utf-8-sig")
            except UnicodeDecodeError:
                text = raw.decode("cp949")  # Korean Windows editors
    except Exception as exc:  # the libraries raise many kinds for a broken file
        raise Unreadable("글자를 읽을 수 없는 파일이에요(스캔본일 수 있어요).") from exc
    if not text.strip():
        raise Unreadable("글자를 읽을 수 없는 파일이에요(스캔본일 수 있어요).")
    return text


def csv_rows(text: str) -> list[str]:
    """One "column: value" block per row; the first row names the columns."""
    rows = list(csv.reader(io.StringIO(text.strip())))
    if len(rows) < 2:
        return []
    head = rows[0]
    return ["\n".join(f"{name}: {value}" for name, value in zip(head, row)) for row in rows[1:] if any(v.strip() for v in row)]


def short_title(text: str, limit: int = 20) -> str:
    """A name for pasted text: its first line up to a "label: " or a sentence end, at most `limit` characters."""
    line = next((x.strip() for x in text.splitlines() if x.strip()), "")
    line = line.lstrip("#>*- ") or line
    head = re.split(r":\s|(?<=[.!?。])\s", line, maxsplit=1)[0].strip().rstrip(".") or line
    if len(head) <= limit:
        return head
    cut = head[: limit - 1]
    if " " in cut:
        cut = cut.rsplit(" ", 1)[0]
    return cut.rstrip() + "…"


def safe_name(name: str) -> str:
    """A file name without folders or characters Windows refuses."""
    cleaned = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", Path(name.replace("\\", "/")).name).strip(" .")
    return cleaned[-120:] or "file"


def to_markdown(title: str, body: str) -> str:
    """The body under its title. A body that opens with a heading of its own keeps one title, not two."""
    text = body.strip()
    first, _, rest = text.partition("\n")
    heading = re.match(r"#{1,6}\s+(.*)", first)
    if heading and heading[1].replace("**", "").strip() == title.strip():
        text = rest.strip()
    elif first.startswith("# "):
        return body
    return f"# {title}\n\n{text}\n"


def to_docx(title: str, body: str) -> bytes:
    """Headings, bullet and numbered lists and **bold**; everything else is a paragraph."""
    from docx import Document

    doc = Document()
    for line in to_markdown(title, body).splitlines():
        if not line.strip():
            continue
        heading = re.match(r"(#{1,4})\s+(.*)", line)
        bullet = re.match(r"\s*[-*]\s+(.*)", line)
        numbered = re.match(r"\s*\d+[.)]\s+(.*)", line)
        if heading:
            doc.add_heading(heading[2].replace("**", ""), level=len(heading[1]))
            continue
        style = "List Bullet" if bullet else "List Number" if numbered else None
        content = (bullet or numbered)[1] if style else line
        paragraph = doc.add_paragraph(style=style)
        for i, part in enumerate(content.split("**")):
            paragraph.add_run(re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", "", part)).bold = i % 2 == 1
    out = io.BytesIO()
    doc.save(out)
    return out.getvalue()
