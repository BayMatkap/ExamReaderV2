"""Local two-page regression. Never copy inputs or outputs to source control."""
import argparse
import json
from pathlib import Path
import subprocess
import struct
from tempfile import TemporaryDirectory
from time import perf_counter

import cv2 as cv
import numpy as np

parser = argparse.ArgumentParser()
parser.add_argument("cli", type=Path)
parser.add_argument("folder", type=Path)
parser.add_argument("out", type=Path)
parser.add_argument("--before", type=Path)
args = parser.parse_args()
out = args.out.resolve()
out.mkdir(exist_ok=True, parents=True)
log = {}
# Teacher marks on these two blank sheets only, measured in flat-page height.
# Check points on the last strokes in the original photographs, one per answer.
examples = [
    ([.245, .409, .561], [(520,1593), (480,2059), (770,2868)]),
    ([.143, .32, .491, .662], [(1890,1487), (1240,1861), (552,2380), (1325,3050)])
]


def run(key, image, blank="-", dest=None, rows=(), cli=None):
    command = [str((cli or args.cli).resolve()), str(image), str(blank)]
    if dest:
        command.extend([str(dest), *map(str, rows)])
    start = perf_counter()
    frame, final = map(json.loads, subprocess.check_output(command).splitlines())
    log[key] = dict(preview=frame, final=final, elapsed_ms=round((perf_counter()-start)*1000))
    print(key, frame["status"], final["status"], final["inliers"])
    return frame, final


def save(name, image):
    assert cv.imwrite(str(out/name), image, [cv.IMWRITE_JPEG_QUALITY, 95])


def small(image, w=560):
    return cv.resize(image, (w, round(image.shape[0]*w/image.shape[1])), interpolation=cv.INTER_AREA)


def plot(image, corners, color):
    overlay = image.copy()
    if corners:
        pts = np.rint(np.array(corners).reshape(-1, 2)).astype(np.int32)
        cv.polylines(overlay, [pts], True, color, 12, cv.LINE_AA)
        for x, y in pts:
            cv.circle(overlay, (x,y), 29, (255,255,255), -1)
            cv.circle(overlay, (x,y), 21, color, -1)
    return overlay


def figure(src, label, link=None):
    return f'<figure><a href="{link or src}"><img loading="lazy" src="{src}" alt="{label}"></a><figcaption>{label}</figcaption></figure>'


html = """<!doctype html><html lang=tr><meta charset=utf-8>
<meta name=viewport content="width=device-width,initial-scale=1">
<title>ExamReader • İki sayfanın tarama kontrolü</title>
<style>
*{box-sizing:border-box}body{margin:0 auto;padding:3vw;max-width:1460px;background:#eff3f3;color:#132927;font:16px/1.55 system-ui}
nav,a{color:#00665f}nav{display:flex;gap:24px;flex-wrap:wrap}h1,h2{line-height:1.14;letter-spacing:-.035em}
h1{font-size:clamp(32px,4vw,58px);margin:26px 0 12px}h2{font-size:32px;margin:54px 0 12px}
.grid{display:grid;gap:14px;grid-template-columns:repeat(auto-fit,minmax(min(100%,210px),1fr))}
figure{margin:0;background:white;border:1px solid #d8e1e1;border-radius:10px;overflow:hidden}
figcaption{padding:10px 15px;font-weight:600}img{display:block;width:100%;object-fit:contain}
.grid img{height:clamp(275px,28vw,450px)}p{max-width:92ch}
.crops{display:grid;gap:16px;grid-template-columns:repeat(auto-fit,minmax(min(100%,500px),1fr));align-items:start}
.stats{background:#134744;color:#fff;padding:14px 18px;border-radius:10px;margin:18px 0}
.mix{max-width:630px;margin:auto;position:relative}.mix img+img{position:absolute;top:0}
input{width:100%;accent-color:#007e76}summary{cursor:pointer;font-weight:650;padding:16px 0;color:#00665f}
</style><nav><strong>ExamReader 0.1.6</strong><a href="#p1">Sayfa 1</a><a href="#p2">Sayfa 2</a>
<a href="measurements.json">Ölçümler</a></nav>
<h1>Hizalama ve soru kırpımları</h1>
<p>Yerel dosya deneyi · İki ayrı boş şablon ve iki dolu sayfa. Küçük görsellerde kimlik satırı kapalı.
Görsellere tıklayınca özgün dosyalar tam boy açılır ve kimlik alanı görünebilir. Bu klasörü paylaşmayın.</p>
<p>Yeşil çizgi yeni fotoğraf tespitini, turuncu çizgi eski önizlemeyi gösterir. Soru başlangıçları boş sayfada elle işaretlendi. Okuma görüntülerine OCR uygulanmadı.</p>"""
for i, (rows, points) in enumerate(examples, 1):
    blank, src = [args.folder.resolve()/f"{n}{i}.png" for n in ("bos", "dolu")]
    name = f"page{i}"
    ref = out/f"blank{i}.jpg"
    dest = out/f"{name}.jpg"
    original = cv.imread(str(src))
    assert original.shape[:2] == (3840,2160)
    original_safe = original.copy()
    if i == 1:
        original_safe[944:1080,300:1740] = (65,61,48)
    cards = []
    save(name+"-photo.jpg", small(original_safe))
    cards.append(figure(name+"-photo.jpg", "Orijinal fotoğraf", src.as_uri()))
    if args.before:
        old, failed = run(name+"-baseline", src, blank, cli=args.before)
        save(name+"-before.jpg", small(plot(original_safe,old["corners"],(15,101,247)),1000))
        cards.append(figure(name+"-before.jpg", "Önceki sürüm · Son karar "+failed["status"]))
    _, template = run(name+"-blank", blank, dest=ref)
    preview, result = run(name, src, blank, dest, rows)
    _, wrong = run(name+"-wrong", src, args.folder/f"bos{3-i}.png")
    assert template["status"] == preview["status"] == result["status"] == "ok"
    assert wrong["status"] == "mismatch" and not wrong["pageMatrix"]
    assert template["angle"] == result["angle"] and len(rows) == len(result["regions"])
    corners = plot(original_safe,result["corners"],(82,224,37))
    save(name+"-corners.jpg",small(corners,1100))
    cards.append(figure(name+"-corners.jpg","Yeni köşeler"))
    cards.append(figure(ref.name,"Boş şablon"))
    read = cv.imread(str(out/f"{name}-read.png"),0)
    flat = cv.imread(str(dest))
    assert flat.shape[:2] == read.shape == (2896,2048)
    if i == 1:
        flat[468:577,130:1720] = (65,61,48)
    save(name+"-safe.jpg", small(flat,1100))
    cards.append(figure(name+"-safe.jpg","Şablona hizalanmış",dest.name))
    html += f'''<section id="p{i}"><h2>Sayfa {i} · {src.name}</h2>
    <div class="stats">{blank.name} ile eşleşti &nbsp; / &nbsp; {result["inliers"]} geometrik destek
    &nbsp; / &nbsp; %{result["overlap"]*100:.2f} baskı örtüşmesi &nbsp; / &nbsp; Diğer sayfa reddedildi</div>
    <div class="grid">{"".join(cards)}</div>
    <details><summary>Üst üste karşılaştır · Kaydırarak dolu sayfayı göster</summary>
    <div class="mix"><img src="{ref.name}"><img id="mix{i}" src="{name}-safe.jpg" style="opacity:.5"></div>
    <input aria-label="Dolu sayfa görünürlüğü" type=range value=50 oninput="document.getElementById('mix{i}').style.opacity=this.value/100"></details>
    <h3>Okuma için hazırlanan görüntüler</h3><p><a href="{name}-read.png">Tam sayfa · 2048 × 2896</a> · Boşluk bulunamadığında bitişik kırpımlar yazıyı korumak için örtüşür.</p><div class="crops">'''
    projected = cv.perspectiveTransform(np.float32([points]), np.array(result["pageMatrix"]).reshape(3,3))[0]
    log[name]["last_line_margins_px"] = []
    for j, ((x,y,w,h), (px,py)) in enumerate(zip(result["regions"], projected),1):
        crop = f"{name}-q{j}.png"
        assert x <= px < x+w and y <= py < y+h, (crop,px,py)
        assert np.array_equal(cv.imread(str(out/crop),0),read[y:y+h,x:x+w])
        log[name]["last_line_margins_px"].append(round(float(y+h-py)))
        html += figure(crop, f"Soru {j if i==1 else j+3} · {w} × {h}")
    html += '</div></section>'
    # Keep the annotated points independent of corner/print detection.
    with TemporaryDirectory(dir=out) as tmp:
        shade = original.copy()
        shade[:,:1020] //= 3
        for kind, image in [('top',original[910:]), ('bottom',original[:2920]),
                            ('left',original[:,400:]), ('blur',cv.GaussianBlur(original,(55,55),11)),
                            ('shadow',shade), ('contrast',cv.convertScaleAbs(original,alpha=.1,beta=165)),
                            ('rotated',cv.rotate(original,cv.ROTATE_90_CLOCKWISE))]:
            path = Path(tmp)/'input.jpg'
            assert cv.imwrite(str(path), image, [cv.IMWRITE_JPEG_QUALITY,96])
            a,d = run(name+"-"+kind,path,blank,Path(tmp)/"result.jpg",rows)
            for probe in (a,d):
                assert (probe["status"] == "ok") == (kind=="rotated"), (kind,probe)
            if kind != "rotated":
                assert not (Path(tmp)/"result.jpg").exists()
        # Write a portrait photo whose stored pixels are sideways. EXIF 8
        # applies a counterclockwise rotation on decode, as a phone can do.
        orientation = struct.pack("<2sHIHHHI", b"II",42,8,1,0x112,3,1)
        orientation += struct.pack("<HI",8,0) + b"\x00\x00"
        app1 = b"Exif\0\0"+orientation
        _, jpeg = cv.imencode(".jpg",cv.rotate(original,cv.ROTATE_90_CLOCKWISE),
                              [cv.IMWRITE_JPEG_QUALITY,96])
        encoded=jpeg.tobytes()
        path=Path(tmp)/"exif.jpg"
        path.write_bytes(encoded[:2]+b"\xff\xe1"+struct.pack(">H",len(app1)+2)+app1+encoded[2:])
        _, exif = run(name+"-exif",path,blank,Path(tmp)/"exif-scan.jpg",rows)
        assert (exif["status"],exif["imageWidth"],exif["imageHeight"]) == ("ok",2160,3840), exif
(out/"measurements.json").write_text(json.dumps(log,indent=2),encoding="utf-8")
(out/"index.html").write_text(html+"</html>",encoding="utf-8")
