"""Compare the desktop ExamReader with the exact C++ core linked into Android."""
import argparse
import json
import subprocess
import sys
from pathlib import Path
import cv2 as cv
import numpy as np

parser = argparse.ArgumentParser()
parser.add_argument("cli", type=Path)
parser.add_argument("--reference", type=Path, default=Path("../ExamReader/src"))
parser.add_argument("--out", type=Path, default=Path("pilot"))
parser.add_argument("--pair", nargs=2, metavar=("BLANK", "PHOTO"), action="append")
args = parser.parse_args()
sys.path.insert(0, str(args.reference.resolve()))
from examreader.page_alignment import check_capture, CaptureError

args.out.mkdir(exist_ok=True, parents=True)
rows = []


def compare(name, blank, photo, starts=()):
    dest = args.out / (name+"-aligned.jpg")
    raw = subprocess.check_output([args.cli.resolve(), photo, blank, dest, *map(str, starts)], text=True)
    preview, mobile = map(json.loads, raw.splitlines())
    image = cv.imread(str(photo))
    try:
        ref = check_capture(image, cv.imread(str(blank)))
    except CaptureError:
        ref = None
    row = dict(case=name, preview=preview["status"], final=mobile["status"],
               python=ref is not None, mobile=mobile["status"] == "ok")
    if ref and row["mobile"]:
        a = np.array(mobile["matrix"]).reshape(3, 3)
        b = np.array(ref.matrix)
        corners = np.float32(mobile["corners"]).reshape(1, 4, 2)
        def project(m):
            return cv.perspectiveTransform(corners, m)
        row["max_px"] = round(float(np.linalg.norm(project(a)-project(b), axis=2).max()), 3)
        assert cv.imread(str(dest)).shape == (2896,2048,3)
        assert len(mobile["pageMatrix"]) == 9
    rows.append(row)
    print(row)
    return mobile


def form(i, answers=False):
    page = np.full((1120, 800, 3), 249, np.uint8)
    def label(s, x, y, scale=.8):
        cv.putText(page, s, (x, y), 0, scale, (30, 30, 30), 2, cv.LINE_AA)
    label("EXAMREADER   /   DEMO                         0"+str(i), 50, 80)
    rng = np.random.default_rng(i)
    for k in range(5):
        y = 165+k*190
        a,b,c = rng.integers(10,90,3)
        label(f"{k+1}.   ( {a} + {b} ) x {c} = ?", 55, y, 1)
        for x in range(480,730,25):
            height = int(rng.integers(6,60))
            cv.rectangle(page,(x,y-height),(x+13,y),(50,50,50),-1)
        if answers:
            cv.putText(page,str((a+b)*c),(135,y+89),cv.FONT_HERSHEY_SCRIPT_SIMPLEX,
                       1.6,(153,70,14),3,cv.LINE_AA)
    return page


def photo(page, student=False):
    src = np.float32([[0,0],[799,0],[799,1119],[0,1119]])
    quad = ([[160,80],[977,155],[1020,1370],[80,1330]] if student else
            [[105,135],[965,86],[1010,1310],[160,1360]])
    return cv.warpPerspective(page, cv.getPerspectiveTransform(src,np.float32(quad)),
                              (1100,1440),borderValue=(52,58,62))


def save(name, image):
    path = args.out / (name+".jpg")
    assert cv.imwrite(str(path), image)
    return path


def check_scanned_pages():
    for expected, other, starts in [(1, 2, (.2,)), (2, 1, (.3, .6))]:
        for captured in [expected, other]:
            output = args.out / f"scanned-{expected}-{captured}.jpg"
            raw = subprocess.check_output([
                args.cli.resolve(), "--scanned", args.out / f"answers{captured}.jpg",
                args.out / f"form{expected}.jpg", args.out / f"form{other}.jpg", output, *map(str, starts),
            ], text=True)
            result = json.loads(raw)
            if expected == captured:
                assert result["status"] == "ok", result
                assert len(result["regions"]) == len(starts), result
                assert cv.imread(str(output)).shape == (2896, 2048, 3)
            else:
                assert result["status"] == "mismatch" and result["reason"] == "wrongPage", result
                assert not output.exists()
            print(f"Scanned page {captured}/{expected}: {result['status']} ({result['reason']})")
    output = args.out / "scanned-ambiguous.jpg"
    raw = subprocess.check_output([
        args.cli.resolve(), "--scanned", args.out / "answers1.jpg",
        args.out / "form1.jpg", args.out / "form1.jpg", output,
    ], text=True)
    result = json.loads(raw)
    assert result["status"] == "mismatch" and result["reason"] == "pageOrder", result
    assert not output.exists()
    # ML Kit enhanced blank with faint vertical streaks and 2% student border jitter must pass.
    streaky = form(1)
    for x in range(80, 740, 29):
        streaky[:, x:x+2] = np.minimum(streaky[:, x:x+2], 165)
    streaky_path = save("form1-streaky", streaky)
    ans_jitter = form(1, True)[18:-18, 12:-12]
    jitter_path = save("answers1-jitter", ans_jitter)
    jitter_out = args.out / "scanned-jitter.jpg"
    raw = subprocess.check_output([
        args.cli.resolve(), "--scanned", jitter_path, streaky_path,
        args.out / "form2.jpg", jitter_out, ".2", ".5",
    ], text=True)
    result = json.loads(raw)
    assert result["status"] == "ok" and len(result["regions"]) == 2, result
    # A bottom-clipped ML Kit scan must still be rejected for answerArea.
    clipped_path = save("answers1-clipped", form(1, True)[:1030, :])
    clipped_out = args.out / "scanned-clipped.jpg"
    raw = subprocess.check_output([
        args.cli.resolve(), "--scanned", clipped_path, args.out / "form1.jpg",
        args.out / "form2.jpg", clipped_out, ".2", ".5",
    ], text=True)
    result = json.loads(raw)
    assert result["status"] == "alignment" and result["reason"] == "answerArea", result
    assert not clipped_out.exists()


def repeat_capture(image):
    # Mild local curvature, different exposure, and a little optical blur.
    h, w = image.shape[:2]
    x, y = np.meshgrid(np.arange(w, dtype=np.float32), np.arange(h, dtype=np.float32))
    warped = cv.remap(image, x + 7.2*np.sin(y/200), y + 5.2*np.sin(x/140), cv.INTER_LINEAR)
    smooth = cv.GaussianBlur(warped, (7, 7), 1.2)
    gain = .64 + .25*y/h
    return (smooth*gain[:, :, None] + 26).astype(np.uint8)


if args.pair:
    for i, (blank, image) in enumerate(args.pair):
        compare("pair"+str(i), blank, image)
else:
    for i in [1,2]:
        save(f"form{i}", form(i))
        save(f"answers{i}", form(i, True))
    check_scanned_pages()
    blank = save("blank1", photo(form(1)))
    second = save("blank2", photo(form(2)))
    good = photo(form(1,True),True)
    other = photo(form(2,True),True)
    shade = good.copy()
    shade[:, :508] //= 3
    # Same printed details and visible page, but trusting the homography
    # would displace the bottom of the page beyond the output canvas.
    shifted = cv.warpAffine(form(1,True), np.float32([[1,0,0],[0,1,105]]),
                            (800,1120),borderValue=(249,249,249))
    for name, image in [
        ("first",good), ("rotated",cv.rotate(good,cv.ROTATE_90_CLOCKWISE)),
        ("inverted",cv.rotate(good,cv.ROTATE_180)), ("wrong",other), ("similar",photo(form(2))),
        ("shifted",photo(shifted,True)),
        ("clipped",good[310:]), ("blur",cv.GaussianBlur(good,(51,51),10)),
        ("shadow",shade), ("contrast",cv.convertScaleAbs(good,alpha=.06,beta=175))
    ]:
        compare(name,blank,save(name,image))
    compare("second",second,save("student2",other))
    compare("repeat",blank,save("repeat",repeat_capture(photo(form(1),True))))
    # The entire remaining piece is visible and its print still matches,
    # but it is shorter than the template and loses the bottom answer area.
    truncated = form(1,True)
    truncated[1048:] = (52,58,62)
    shortened = compare("shortened",blank,save("shortened",photo(truncated,True)),(.25,.55,.8))
    assert shortened["status"]=="alignment" and shortened["reason"]=="answerArea", shortened
    assert not (args.out/"shortened-aligned.jpg").exists()

(args.out/"comparison.json").write_text(json.dumps(rows,indent=2))
if not args.pair:
    for row in rows:
        valid = row["case"] in ("first","second","rotated","inverted","repeat")
        assert row["mobile"] == valid, row
        assert (row["preview"]=="ok") == (valid or row["case"] in ("wrong","similar","shifted","shortened")), row
        if row["case"] == "shifted":
            assert row["final"] == "alignment", row
        if valid and row["case"] != "repeat":
            assert row["python"] and row["max_px"] < 5, row

