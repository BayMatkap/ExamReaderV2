"""Prepare synthetic camera input for the Pixel 4 API 34 imagefile emulator."""
import argparse
from pathlib import Path
import cv2
import numpy as np

parser = argparse.ArgumentParser()
parser.add_argument("case", choices=["blank1", "blank2", "first", "student2", "contrast", "blur", "shadow", "clipped"])
parser.add_argument("--root", type=Path, default=Path("D:/Temp/ExamReaderV2"))
args = parser.parse_args()
source = args.root / "pilot" / (args.case + ".jpg")
out = args.root / "input.jpg"
if args.case == "clipped":
    # A full-size input at this emulator's zoom puts the sheet corners outside the frame.
    out.write_bytes((args.root / "pilot/first.jpg").read_bytes())
else:
    image = cv2.imread(str(source))
    assert image is not None, source
    frame = np.full((960, 1280, 3), 55, np.uint8)
    frame[158:802, 24:516] = cv2.resize(image, (492, 644), interpolation=cv2.INTER_AREA)
    assert cv2.imwrite(str(out), frame, [cv2.IMWRITE_JPEG_QUALITY, 99])
