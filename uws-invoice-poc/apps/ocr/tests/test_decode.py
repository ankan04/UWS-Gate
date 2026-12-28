"""Run from apps/ocr: python -m pytest"""
import base64
import io
import json

import cv2
import numpy as np
import pytest
import zxingcpp
from fastapi import HTTPException
from PIL import Image
from pypdf import PdfReader, PdfWriter

import main


def as_pdf(*pages):
    out = io.BytesIO()
    pages[0].save(out, "PDF", save_all=True, append_images=pages[1:], resolution=150)
    return out.getvalue()


def a4(color):
    return Image.new("RGB", (1240, 1754), color)


def error(raw):
    with pytest.raises(HTTPException) as e:
        main.decode(raw)
    assert e.value.status_code == 422
    return e.value.detail


def test_photo_still_opens_as_one_page():
    ok, png = cv2.imencode(".png", np.full((200, 300, 3), 255, np.uint8))
    img, pages = main.decode(png.tobytes())
    assert img.shape == (200, 300, 3) and pages == 1


def test_pdf_reads_first_page_and_counts_the_rest():
    img, pages = main.decode(as_pdf(a4("red"), a4("blue")))
    assert pages == 2
    b, g, r = img[img.shape[0] // 2, img.shape[1] // 2]
    assert r > 200 and b < 50  # page 1, in OpenCV's BGR order
    assert 3400 <= max(img.shape[:2]) <= 3600


def test_dense_einvoice_qr_survives_the_pdf():
    enc = lambda s: base64.urlsafe_b64encode(s.encode()).decode().rstrip("=")
    data = json.dumps({"SellerGstin": "29ABCDE1234F1Z5", "DocNo": "INV-1", "Irn": "a" * 64})
    text = ".".join([enc('{"alg":"RS256"}'), enc(json.dumps({"data": data})), "x" * 342])
    code = zxingcpp.create_barcode(text, zxingcpp.BarcodeFormat.QRCode)
    qr = Image.fromarray(np.array(zxingcpp.write_barcode_to_image(code, scale=4))).convert("RGB")
    page = Image.new("RGB", (2480, 3508), "white")  # A4 at 300 dpi
    page.paste(qr.resize((413, 413)), (1900, 150))  # 35 mm
    out = io.BytesIO()
    page.save(out, "PDF", resolution=300)
    img, _ = main.decode(out.getvalue())
    assert main.read_qr(img)["DocNo"] == "INV-1"


def test_locked_pdf():
    w = PdfWriter(clone_from=PdfReader(io.BytesIO(as_pdf(a4("white")))))
    w.encrypt("secret", algorithm="RC4-128")
    out = io.BytesIO()
    w.write(out)
    assert error(out.getvalue()) == "pdf_locked"


def test_damaged_pdf():
    assert error(b"%PDF-1.7\nnot really a pdf") == "pdf_damaged"


@pytest.mark.parametrize("head", [b"PK\x03\x04", bytes.fromhex("d0cf11e0a1b11ae1")])
def test_office_file(head):
    assert error(head + b"\0" * 100) == "office_file"


def test_other_file():
    assert error(b"hello") == "not_an_image"


def test_every_page_is_opened_up_to_the_limit():
    imgs, pages = main.decode_pages(as_pdf(a4("red"), a4("blue"), a4("green")))
    assert pages == 3 and len(imgs) == 3
    assert imgs[1][100, 100][0] > 200  # blue
    imgs, pages = main.decode_pages(as_pdf(*[a4("white")] * (main.MAX_PDF_PAGES + 2)))
    assert pages == main.MAX_PDF_PAGES + 2 and len(imgs) == main.MAX_PDF_PAGES
