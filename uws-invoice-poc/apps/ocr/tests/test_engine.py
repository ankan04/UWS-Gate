"""The faster engine must read exactly what RapidOCR reads by itself."""
import cv2
import numpy as np
from rapidocr_onnxruntime import RapidOCR

import main

LINES = ["TAX INVOICE", "Invoice No. ELB/SL/WC/1323", "Dated 18-Dec-26", "Vehicle No. KL40F2506", "GSTIN 32AADCS5616E1ZQ", "Grand Total 33,645.00"]


def page():
    img = np.full((900, 1280, 3), 245, np.uint8)
    for i, text in enumerate(LINES):
        cv2.putText(img, text, (80, 120 + i * 120), cv2.FONT_HERSHEY_SIMPLEX, 1.3, (20, 20, 20), 3)
    return img


def test_same_text_as_the_original_engine(monkeypatch):
    _, fast = main.read_lines(page())
    monkeypatch.setattr(main, "engine", RapidOCR())
    _, plain = main.read_lines(page())
    texts = lambda passes: [[line["text"] for line in p] for p in passes]
    assert texts(fast) == texts(plain)
    assert any("33,645.00" in t for t in texts(fast)[0])


def test_the_faster_engine_is_the_one_in_use():
    assert isinstance(main.engine.text_det.infer, main.FastModel)
    assert isinstance(main.engine.text_rec.session, main.FastModel)
