"""Smoke tests for the separate system Python document reader."""

import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

import read_doc


class ReaderTest(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()

    def test_plain_and_limits(self):
        target = self.root / "示例.md"
        for encoding in ("utf-8-sig", "utf-16", "gb18030"):
            target.write_text("一本书", encoding=encoding)
            self.assertEqual(read_doc.extract(target), "一本书")
        target.write_text("字" * 90000, encoding="utf-8")
        out = subprocess.check_output([sys.executable, "-B", read_doc.__file__, str(target)])
        data = json.loads(out)
        self.assertEqual(len(data["text"]), 80_000)
        self.assertTrue(data["truncated"])
        for path in ["foo.txt", self.root / "not-a-file.docx", self.root / "code.exe"]:
            with self.assertRaises(read_doc.ReadError):
                read_doc.extract(path)

    def test_pdf(self):
        import pymupdf
        path = self.root / "例.pdf"
        with pymupdf.open() as doc:
            doc.new_page().insert_text((60, 60), "First page")
            doc.new_page().insert_text((60, 60), "Second page")
            doc.save(path)
        text = read_doc.extract(path)
        self.assertIn("First page", text)
        self.assertIn("〔第 2 页〕\nSecond page", text)

    def test_office(self):
        import docx
        import pptx
        import openpyxl
        word = docx.Document()
        word.add_paragraph("文档示例")
        word.add_table(rows=1, cols=1).cell(0, 0).text = "表格"
        doc = self.root / "word.docx"
        word.save(doc)
        self.assertEqual(read_doc.extract(doc), "文档示例\n表格")
        deck = pptx.Presentation()
        slide = deck.slides.add_slide(deck.slide_layouts[0])
        slide.shapes.title.text = "新尝试"
        slides = self.root / "slides.pptx"
        deck.save(slides)
        self.assertIn("新尝试", read_doc.extract(slides))
        wb = openpyxl.Workbook()
        wb.active.append(["数字", 12, "=1+1"])
        xls = self.root / "data.xlsx"
        wb.save(xls)
        result = read_doc.extract(xls)
        self.assertIn("数字\t12", result)
        self.assertNotIn("=1+1", result)


if __name__ == "__main__":
    unittest.main()
