"""OCR service: photo or PDF in, upright text lines + QR contents out.

It knows nothing about invoices. Field picking lives in packages/domain (TypeScript).
"""
import base64
import json
import threading
from pathlib import Path

import cv2
import numpy as np
import openvino
import pypdfium2 as pdfium
import rapidocr_onnxruntime
import zxingcpp
from fastapi import FastAPI, File, HTTPException, UploadFile
from rapidocr_onnxruntime import RapidOCR

app = FastAPI(title="UWS OCR")


class FastModel:
    """Runs one of RapidOCR's own models with OpenVINO: about 3 times faster on a CPU, same text."""
    core = openvino.Core()

    def __init__(self, name):
        path = Path(rapidocr_onnxruntime.__file__).parent / "models" / name
        self.model = self.core.compile_model(path, "CPU", {"PERFORMANCE_HINT": "LATENCY"})

    def __call__(self, batch):
        result = self.model([batch])
        return [result[out].copy() for out in self.model.outputs]


def fast_engine():
    ocr = RapidOCR()
    ocr.text_det.infer = FastModel("ch_PP-OCRv4_det_infer.onnx")
    ocr.text_rec.session = FastModel("ch_PP-OCRv4_rec_infer.onnx")
    return ocr


engine = fast_engine()
lock = threading.Lock()  # one scan at a time; the models already use every core
pdf_lock = threading.Lock()  # PDFium is not thread-safe

# The page is read three times with different sizes and contrast. Small print misreads
# differently each time, so the domain package can vote between the reads.
# RapidOCR shrinks anything above 2000 px itself, so there is no point going larger.
SMALL_PHOTO_PASSES = (("contrast", 1280), ("sharp", 1280), ("contrast", 1920))
LARGE_PHOTO_PASSES = (("contrast", 1920), ("sharp", 1920), ("contrast", 1600))
MIN_CONF = 0.3  # keep blurry text; the vote and the guard deal with it
MAX_PIXELS = 60_000_000
PDF_SIDE = 3500  # longest side in pixels: A4 at about 300 dpi, enough for the dense e-invoice QR
MAX_PDF_PAGES = 5  # each page takes about 10 seconds to read
OFFICE_HEADS = (b"PK\x03\x04", bytes.fromhex("d0cf11e0a1b11ae1"))  # docx/xlsx, doc/xls


def resize_to(img, side):
    s = side / max(img.shape[:2])
    return cv2.resize(img, None, fx=s, fy=s, interpolation=cv2.INTER_CUBIC if s > 1 else cv2.INTER_AREA)


def upright(img):
    """Return (rotated image, degrees clockwise applied)."""
    small = resize_to(img, 1280)
    boxes, _ = engine.text_det(small)
    if boxes is None or len(boxes) == 0:
        return img, 0
    size = lambda b: (np.ptp(b[:, 0]), np.ptp(b[:, 1]))
    tall = sum(h > w for w, h in map(size, boxes))
    turn = 0
    if tall > len(boxes) / 2:
        turn = 90
        small = cv2.rotate(small, cv2.ROTATE_90_CLOCKWISE)
        boxes, _ = engine.text_det(small)
        if boxes is None or len(boxes) == 0:
            return img, 0
    # Read the widest lines both ways up and keep whichever reads better.
    crops = []
    for b in sorted(boxes, key=lambda b: -np.ptp(b[:, 0]))[:16]:
        x0, y0 = np.maximum(b.min(axis=0).astype(int) - 2, 0)
        x1, y1 = b.max(axis=0).astype(int) + 2
        crops.append(small[y0:y1, x0:x1])

    def score(cs):
        res, _ = engine.text_rec(cs)
        return sum(float(r[1]) * len(r[0]) for r in res)

    if score([cv2.rotate(c, cv2.ROTATE_180) for c in crops]) > score(crops):
        turn += 180
    code = {90: cv2.ROTATE_90_CLOCKWISE, 180: cv2.ROTATE_180, 270: cv2.ROTATE_90_COUNTERCLOCKWISE}
    return (cv2.rotate(img, code[turn]) if turn else img), turn


def straighten(img):
    """Return (image with level text, the 2x3 matrix used). The matrix is None if nothing was done.

    A photo tilted by a few degrees puts a value level with the label of the row above it.
    """
    small = resize_to(img, 1280)
    boxes, _ = engine.text_det(small)
    if boxes is None or len(boxes) < 8:
        return img, None
    slopes = [np.degrees(np.arctan2(b[1][1] - b[0][1], b[1][0] - b[0][0])) for b in boxes if b[1][0] - b[0][0] > 100]
    tilt = float(np.median(slopes)) if len(slopes) >= 5 else 0.0
    if not 0.4 < abs(tilt) < 15:
        return img, None
    h, w = img.shape[:2]
    m = cv2.getRotationMatrix2D((w / 2, h / 2), tilt, 1)
    cos, sin = abs(m[0, 0]), abs(m[0, 1])
    new_w, new_h = int(h * sin + w * cos), int(h * cos + w * sin)
    m[:, 2] += (new_w - w) / 2, (new_h - h) / 2
    return cv2.warpAffine(img, m, (new_w, new_h), flags=cv2.INTER_CUBIC, borderValue=(255, 255, 255)), m


def at_edge(box, scale, m, shape):
    """Whether a line of text touches the edge of the original photo, so its end may be cut off."""
    h, w = shape[:2]
    pts = np.array(box, dtype=float) * scale
    if m is not None:
        back = cv2.invertAffineTransform(m)
        pts = pts @ back[:, :2].T + back[:, 2]
    near = 0.006 * max(h, w)
    return bool((pts[:, 0] < near).any() or (pts[:, 0] > w - near).any())


def enhance(img, how):
    if how == "sharp":
        return cv2.addWeighted(img, 2, cv2.GaussianBlur(img, (0, 0), 1.5), -1, 0)
    lab = cv2.cvtColor(img, cv2.COLOR_BGR2LAB)
    light, a, b = cv2.split(lab)
    light = cv2.createCLAHE(2.5, (8, 8)).apply(light)
    return cv2.cvtColor(cv2.merge((light, a, b)), cv2.COLOR_LAB2BGR)


def read_lines(img, m=None, shape=None):
    """Line positions are always given on a page whose longest side is 1280.

    m and shape: how the photo was straightened, and its size before that.
    """
    shape = shape or img.shape
    page = resize_to(img, 1280)
    passes = []
    for how, side in LARGE_PHOTO_PASSES if max(img.shape[:2]) >= 1900 else SMALL_PHOTO_PASSES:
        k = side / 1280
        source = enhance(page, how) if side == 1280 else resize_to(enhance(img, how), side)
        res, _ = engine(source, use_cls=False, text_score=MIN_CONF)
        lines = []
        for box, text, conf in res or []:
            xs = [p[0] / k for p in box]
            ys = [p[1] / k for p in box]
            lines.append({"text": text, "conf": round(float(conf), 3),
                          "x0": round(min(xs)), "y0": round(min(ys)), "x1": round(max(xs)), "y1": round(max(ys)),
                          **({"cut": True} if at_edge(box, max(img.shape[:2]) / side, m, shape) else {})})
        passes.append(lines)
    return page, passes


def parse_einvoice(text):
    """GST e-invoice QR = JWT whose payload has `data`. The signature is NOT verified in this POC."""
    try:
        part = text.split(".")[1]
        payload = json.loads(base64.urlsafe_b64decode(part + "=" * (-len(part) % 4)))
        data = payload["data"]
        data = json.loads(data) if isinstance(data, str) else data
        return data if "DocNo" in data else None
    except Exception:
        return None


def read_qr(img):
    for scale in (1, 2):
        if scale == 2 and max(img.shape[:2]) > 2600:
            break
        v = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        if scale > 1:
            v = cv2.resize(v, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC)
        for code in zxingcpp.read_barcodes(v):
            data = parse_einvoice(code.text)
            if data:
                return data
    return None


def decode_pdf(raw):
    """Return (the first pages as images, number of pages in the file)."""
    with pdf_lock:
        try:
            with pdfium.PdfDocument(raw) as pdf:
                pdf.init_forms()  # so filled-in form fields are drawn too
                images = []
                for n in range(max(1, min(len(pdf), MAX_PDF_PAGES))):
                    page = pdf[n]
                    pixels = page.render(scale=PDF_SIDE / max(page.get_size())).to_numpy()
                    images.append(pixels[:, :, :3].copy())  # drop any alpha; copy before the PDF closes
                return images, len(pdf)
        except pdfium.PdfiumError as e:
            locked = getattr(e, "err_code", None) == pdfium.raw.FPDF_ERR_PASSWORD
            raise HTTPException(422, "pdf_locked" if locked else "pdf_damaged")
        except (IndexError, ZeroDivisionError):  # no pages, or an empty page
            raise HTTPException(422, "pdf_damaged")


def decode(raw):
    """Return (first page, number of pages in the file)."""
    images, pages = decode_pages(raw)
    return images[0], pages


def decode_pages(raw):
    """Return (pages as images, number of pages in the file)."""
    pages = 1
    # imdecode also applies the phone's EXIF rotation
    try:
        img = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)
    except cv2.error:
        img = None
    images = [img]
    if img is None and b"%PDF-" in raw[:1024]:
        images, pages = decode_pdf(raw)
    if images[0] is None:
        raise HTTPException(422, "office_file" if raw.startswith(OFFICE_HEADS) else "not_an_image")
    if any(i.shape[0] * i.shape[1] > MAX_PIXELS or min(i.shape[:2]) < 50 for i in images):
        raise HTTPException(422, "bad_image_size")
    return images, pages


@app.get("/health")
def health():
    return {"ok": True}


def read_page(img):
    img, turn = upright(img)
    shape = img.shape
    img, m = straighten(img)
    page, passes = read_lines(img, m, shape)
    sharpness = float(cv2.Laplacian(cv2.cvtColor(page, cv2.COLOR_BGR2GRAY), cv2.CV_64F).var())
    ok, jpg = cv2.imencode(".jpg", resize_to(img, min(2000, max(img.shape[:2]))), [cv2.IMWRITE_JPEG_QUALITY, 85])
    return img, {"rotated": turn, "sharpness": round(sharpness, 1), "width": page.shape[1], "height": page.shape[0],
                 "passes": passes, "uprightJpeg": base64.b64encode(jpg).decode()}


@app.post("/read")
def read(photo: UploadFile = File(...), qr_photo: UploadFile | None = File(None)):
    """The first page, with any other pages under `more`."""
    images, pages = decode_pages(photo.file.read())
    qr_img = decode(qr_photo.file.read())[0] if qr_photo else None
    with lock:
        results = [read_page(i) for i in images]
        qr = read_qr(qr_img) if qr_img is not None else None
        for img, _ in results:
            qr = qr or read_qr(img)
    first, *more = [r for _, r in results]
    return {**first, "pages": pages, "qr": qr, "more": more}
