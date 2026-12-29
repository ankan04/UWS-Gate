"""Tilted photos are made level, and text cut off by the edge of the photo is marked."""
import cv2
import numpy as np

import main


def page(tilt=0):
    img = np.full((1280, 960, 3), 245, np.uint8)
    for i in range(12):
        cv2.putText(img, f"Invoice Number {i} INV-{1000 + i}", (150, 200 + i * 70), cv2.FONT_HERSHEY_SIMPLEX, 0.9, (20, 20, 20), 2)
    m = cv2.getRotationMatrix2D((480, 640), tilt, 1)
    return cv2.warpAffine(img, m, (960, 1280), borderValue=(245, 245, 245))


def slope(img):
    boxes, _ = main.engine.text_det(img)
    return float(np.median([np.degrees(np.arctan2(b[1][1] - b[0][1], b[1][0] - b[0][0])) for b in boxes]))


def test_tilted_page_is_made_level():
    for tilt in (5, -5):
        assert abs(slope(page(tilt))) > 4
        level, m = main.straighten(page(tilt))
        assert m is not None and abs(slope(level)) < 0.7


def test_level_or_empty_page_is_left_alone():
    img = page()
    assert main.straighten(img)[0] is img
    blank = np.full((1280, 960, 3), 255, np.uint8)
    assert main.straighten(blank)[0] is blank


def test_text_cut_by_the_edge_is_marked():
    img = page()
    cv2.putText(img, "Synthite Industries Private Limited", (560, 1150), cv2.FONT_HERSHEY_SIMPLEX, 0.9, (20, 20, 20), 2)
    _, passes = main.read_lines(img)
    assert [line["text"][:8] for line in passes[0] if line.get("cut")] == ["Synthite"]
    tilted = cv2.warpAffine(img, cv2.getRotationMatrix2D((480, 640), 4, 1), (960, 1280), borderValue=(245, 245, 245))
    level, m = main.straighten(tilted)
    _, passes = main.read_lines(level, m, tilted.shape)
    cut = [line["text"] for line in passes[0] if line.get("cut")]
    assert len(cut) == 1 and cut[0].startswith("Synthite")
