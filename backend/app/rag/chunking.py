import re
from dataclasses import dataclass

import tiktoken

MAX_CHUNK_TOKENS = 500
OVERLAP_TOKENS = 50

_encoding = tiktoken.get_encoding("cl100k_base")


@dataclass
class Chunk:
    section_heading: str
    content: str
    token_count: int


def count_tokens(text: str) -> int:
    return len(_encoding.encode(text))


def _split_into_sections(body: str) -> list[tuple[str, str]]:
    """Split a markdown body into (heading, content) pairs along '## ' headings.

    Content before the first '## ' heading (e.g. an intro paragraph right under the H1
    title) is kept under an "Overview" heading rather than discarded. The H1 title line
    itself is skipped — the document title already comes from frontmatter.
    """
    current_heading = "Overview"
    current_lines: list[str] = []
    sections: list[tuple[str, str]] = []

    for line in body.splitlines():
        if line.startswith("## "):
            if current_lines:
                sections.append((current_heading, "\n".join(current_lines).strip()))
            current_heading = line[3:].strip()
            current_lines = []
        elif line.startswith("# "):
            continue
        else:
            current_lines.append(line)

    if current_lines:
        sections.append((current_heading, "\n".join(current_lines).strip()))

    return [(heading, content) for heading, content in sections if content]


def _split_long_section(heading: str, content: str) -> list[Chunk]:
    """Recursively split an oversized section on paragraph boundaries, with overlap."""
    paragraphs = [p.strip() for p in re.split(r"\n\s*\n", content) if p.strip()]
    chunks: list[Chunk] = []
    window: list[str] = []
    window_tokens = 0

    for para in paragraphs:
        para_tokens = count_tokens(para)

        if window_tokens + para_tokens > MAX_CHUNK_TOKENS and window:
            text = "\n\n".join(window)
            chunks.append(Chunk(heading, text, count_tokens(text)))

            # Carry trailing paragraphs worth ~OVERLAP_TOKENS into the next chunk,
            # so a cut boundary doesn't lose context that immediately preceded it.
            overlap: list[str] = []
            overlap_tokens = 0
            for p in reversed(window):
                t = count_tokens(p)
                if overlap_tokens + t > OVERLAP_TOKENS:
                    break
                overlap.insert(0, p)
                overlap_tokens += t
            window, window_tokens = overlap, overlap_tokens

        window.append(para)
        window_tokens += para_tokens

    if window:
        text = "\n\n".join(window)
        chunks.append(Chunk(heading, text, count_tokens(text)))

    return chunks


def chunk_markdown_doc(body: str) -> list[Chunk]:
    """Split a document body into chunks, one per '##' section unless a section is
    too long, in which case it's split further on paragraph boundaries."""
    chunks: list[Chunk] = []
    for heading, content in _split_into_sections(body):
        token_count = count_tokens(content)
        if token_count <= MAX_CHUNK_TOKENS:
            chunks.append(Chunk(heading, content, token_count))
        else:
            chunks.extend(_split_long_section(heading, content))
    return chunks


def build_embedded_text(doc_title: str, chunk: Chunk) -> str:
    """Prepend a contextual header so the chunk still makes sense read in isolation."""
    return f"{doc_title} > {chunk.section_heading}\n\n{chunk.content}"
