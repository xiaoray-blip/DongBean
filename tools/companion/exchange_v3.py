"""Single-request offline conversion. Only stdin, in-memory documents and stdout."""
from contextlib import redirect_stdout
import csv
import io
import json
import math
import re
import sys
import unicodedata


def validate(job):
    if not isinstance(job, dict) or set(job) != {"format", "title", "text", "rows"}:
        raise ValueError()
    if job["format"] not in ("csv", "json", "docx", "xlsx", "pdf"):
        raise ValueError()
    bad = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069\ud800-\udfff\ufffe\uffff]")

    def valid(value, limit):
        return isinstance(value, str) and len(value) <= limit and not bad.search(value)

    title, text, rows = job["title"], job["text"], job["rows"]
    if (not valid(title, 120) or not title.strip() or re.search(r"[\t\r\n]", title)
            or not valid(text, 60000) or not isinstance(rows, list) or len(rows) > 1000):
        raise ValueError()
    if rows:
        width = len(rows[0])
        if width < 1 or width > 64 or width * len(rows) > 10000:
            raise ValueError()
        for row in rows:
            if not isinstance(row, list) or len(row) != width or not all(valid(s, 8000) for s in row):
                raise ValueError()
    if len(title) + len(text) + sum(len(s) for row in rows for s in row) > 60000:
        raise ValueError()
    if not text.strip() and not any(s.strip() for row in rows for s in row):
        raise ValueError()
    return title, text, rows


def csv_field(s):
    # Check after Unicode normalization and disregard invisible prefixes.
    # Never evaluate expressions or silently normalize identifiers.
    normalized = unicodedata.normalize("NFKC", s)
    for c in normalized:
        if c in "\t\r\n":
            return "'" + s
        if c.isspace() or unicodedata.category(c) in ("Cf", "Cc", "Mn"):
            continue
        if c in "=+-@":
            return "'" + s
        break
    return s


def csv_bytes(title, text, rows):
    out = io.StringIO(newline="")
    writer = csv.writer(out, quoting=csv.QUOTE_ALL, lineterminator="\r\n")
    data = rows or [[title], *([s] for s in text.splitlines())]
    for row in data:
        writer.writerow([csv_field(s) for s in row])
    return out.getvalue().encode("utf-8-sig")


def json_bytes(title, text, rows):
    return json.dumps(dict(title=title, text=text, rows=rows), ensure_ascii=False, indent=2).encode("utf-8")


def workbook(title, text, rows):
    import xlsxwriter

    out = io.BytesIO()
    options = {"in_memory": True, "strings_to_formulas": False,
               "strings_to_urls": False, "strings_to_numbers": False}
    with xlsxwriter.Workbook(out, options) as book:
        book.set_properties({"title": title, "author": "咚豆"})
        base = {"font_name": "Microsoft YaHei", "font_size": 10, "valign": "vcenter", "text_wrap": True}
        head = book.add_format({**base, "bold": True, "bg_color": "#215854", "font_color": "#FFFFFF"})
        body = [book.add_format({**base, "font_color": "#193132", "bg_color": c})
                for c in ("#FFFFFF", "#EDF6F4")]
        if rows:
            sheet = book.add_worksheet("数据")
            sheet.freeze_panes(1, 0)
            sheet.set_default_row(25)
            width = len(rows[0])
            if len(rows) > 1:
                sheet.autofilter(0, 0, len(rows)-1, width-1)
            for col in range(width):
                n = max(sum(2 if ord(ch) > 255 else 1 for ch in row[col]) for row in rows)
                sheet.set_column(col, col, max(14, min(52, n + 4)))
            for r, row in enumerate(rows):
                for c, value in enumerate(row):
                    style = head if r == 0 else body[r % 2]
                    # Conservative numeric conversion only. Preserve IDs, leading zeros,
                    # expressions, URLs, timestamps, and numbers beyond Excel precision.
                    if (r and len(value) <= 15 and re.fullmatch(r"-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?", value)
                            and not re.search(r"ID|编号|条码|编码|电话|手机|邮编|账号|ISBN", rows[0][c], re.I)):
                        sheet.write_number(r, c, float(value), style)
                    else:
                        sheet.write_string(r, c, value, style)
        notes = book.add_worksheet("说明")
        notes.set_column(0, 0, 98)
        notes.set_row(0, 34)
        notes.write_string(0, 0, title, head)
        row = 1
        for line in text.splitlines():
            for offset in range(0, max(len(line), 1), 420):
                part = line[offset:offset+420]
                notes.write_string(row, 0, part, body[0])
                notes.set_row(row, 20 * max(1, math.ceil(len(part) / 42)))
                row += 1
                if row > 5000:
                    raise ValueError()
    return out.getvalue()


def report(title, text, rows):
    from docx import Document
    from docx.shared import Cm, Pt, RGBColor
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn

    doc = Document()
    doc.core_properties.title = title
    doc.core_properties.author = "咚豆"
    doc.core_properties.comments = ""
    section = doc.sections[0]
    section.page_width, section.page_height = Cm(21), Cm(29.7)
    section.left_margin = section.right_margin = Cm(2)
    section.top_margin = section.bottom_margin = Cm(2)
    normal = doc.styles["Normal"]
    normal.font.name, normal.font.size = "Calibri", Pt(11)
    normal._element.get_or_add_rPr().rFonts.set(qn("w:eastAsia"), "Microsoft YaHei")
    normal.paragraph_format.space_after = Pt(6)
    normal.paragraph_format.line_spacing = 1.3
    doc.add_heading(title, level=0)
    lines = text.splitlines()
    if len(lines) > 5000:
        raise ValueError()
    for line in lines:
        doc.add_paragraph(line)
    if rows:
        # Split wide matrices horizontally so they stay inside the page and
        # below the Word table column limit. Repeat headings on page breaks.
        for start in range(0, len(rows[0]), 6):
            if start:
                doc.add_page_break()
            count = min(6, len(rows[0])-start)
            table = doc.add_table(rows=0, cols=count)
            table.style = "Table Grid"
            table.autofit = False
            for i, values in enumerate(rows):
                row = table.add_row()
                if not i:
                    row._tr.get_or_add_trPr().append(OxmlElement("w:tblHeader"))
                for cell, value in zip(row.cells, values[start:start+count]):
                    shade = OxmlElement("w:shd")
                    shade.set(qn("w:fill"), "215854" if not i else ("EDF6F4" if i % 2 else "FFFFFF"))
                    cell._tc.get_or_add_tcPr().append(shade)
                    p = cell.paragraphs[0]
                    p.paragraph_format.space_after = Pt(3)
                    p.paragraph_format.space_before = Pt(3)
                    run = p.add_run(value)
                    run.font.size = Pt(9)
                    if not i:
                        run.bold = True
                        run.font.color.rgb = RGBColor.from_string("FFFFFF")
    out = io.BytesIO()
    doc.save(out)
    return out.getvalue()


def pdf_report(title, text, rows):
    import pymupdf

    # Use the bundled CJK fallback so extraction and pagination work offline.
    font = pymupdf.Font(fontname="cjk")
    embedded = font.buffer
    ink, accent = (0.10, 0.19, 0.23), (0.13, 0.35, 0.33)
    white, tint = (1, 1, 1), (0.93, 0.97, 0.96)
    left, width, bottom = 46, 503, 776

    def wrap(value, available, size):
        lines = []
        for line in value.expandtabs(4).splitlines() or [""]:
            chars, used = [], 0
            for c in line:
                token = c if font.has_glyph(ord(c)) else "[U+%04X]" % ord(c)
                for glyph in token:
                    step = font.glyph_advance(ord(glyph)) * size
                    if chars and used + step > available:
                        lines.append("".join(chars))
                        chars, used = [], 0
                    chars.append(glyph)
                    used += step
            lines.append("".join(chars))
        return lines

    with pymupdf.open() as doc:
        doc.set_metadata({"title": title, "author": "咚豆"})

        def new_page():
            if doc.page_count >= 160:
                raise ValueError()
            page = doc.new_page(width=595, height=842)
            page.insert_font(fontname="DongBeanCJK", fontbuffer=embedded)
            page.draw_line((left, 792), (left+width, 792), color=accent, width=0.5)
            page.insert_text((left, 810), "咚豆    /    " + str(doc.page_count),
                             fontname="DongBeanCJK", fontsize=9, color=accent)
            return page, 48

        page, y = new_page()
        for line in wrap(title, width, 19):
            page.insert_text((left, y+20), line, fontname="DongBeanCJK", fontsize=19, color=accent)
            y += 29
        y += 12
        for line in wrap(text, width, 11):
            if y + 19 > bottom:
                page, y = new_page()
            if line:
                page.insert_text((left, y+13), line, fontname="DongBeanCJK", fontsize=11, color=ink)
            y += 19
        y += 14
        for start in range(0, len(rows[0]) if rows else 0, 6):
            if start:
                page, y = new_page()
            col_width = width / min(6, len(rows[0])-start)
            for i, row in enumerate(rows):
                cells = [wrap(s, col_width-14, 9) for s in row[start:start+6]]
                n = max(map(len, cells))
                offset = 0
                while offset < n:
                    if y + 24 > bottom:
                        page, y = new_page()
                    take = min(n-offset, int((bottom-y-10)//14))
                    h = take*14+10
                    page.draw_rect((left, y, left+width, y+h), color=None,
                                   fill=accent if not i else (tint if i % 2 else white))
                    for j, lines in enumerate(cells):
                        for k, value in enumerate(lines[offset:offset+take]):
                            if value:
                                page.insert_text((left+7+j*col_width, y+14+k*14), value,
                                                 fontname="DongBeanCJK", fontsize=9, color=white if not i else ink)
                    offset += take
                    y += h
        doc.subset_fonts()
        return doc.tobytes(garbage=3, deflate=True)


def main():
    try:
        raw = sys.stdin.buffer.read(384*1024 + 1)
        if len(raw) > 384*1024:
            raise ValueError()
        with redirect_stdout(sys.stderr):
            job = json.loads(raw.decode("utf8"))
            args = validate(job)
            render = {"csv": csv_bytes, "json": json_bytes, "xlsx": workbook,
                      "docx": report, "pdf": pdf_report}[job["format"]]
            data = render(*args)
            if not data or len(data) > 8*1024*1024:
                raise ValueError()
        sys.stdout.buffer.write(data)
        return 0
    except ImportError:
        return 2
    except ValueError:
        return 3
    except Exception:
        return 1


if __name__ == "__main__":
    sys.exit(main())
