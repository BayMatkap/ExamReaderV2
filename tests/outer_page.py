"""Inner question borders must not pass as the paper on preview or capture."""
import json
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

import cv2 as cv
import numpy as np


def scene(desk, thickness, landscape):
    image = np.full((1280, 960), desk, np.uint8)
    cv.rectangle(image, (75, 68), (884, 1212), 236, -1)
    x, y, w, h = (129, 366, 700, 495) if landscape else (235, 270, 490, 690)
    cv.rectangle(image, (x,y), (x+w,y+h), 18, thickness)
    for i in range(7):
        cv.putText(image, "Question 4   a + b = ?", (x+24,y+62+56*i),
                   cv.FONT_HERSHEY_SIMPLEX, .92, 35, 2, cv.LINE_AA)
    return image


def check(cli, directory):
    errors = []
    with TemporaryDirectory(dir=directory) as tmp:
        path = Path(tmp)/"box.png"
        for name,desk,width,horizontal,cut in [
            ("page",65,12,False,False), ("pale",202,18,True,False),
            ("thin",190,7,False,False), ("cropped",65,14,False,True),
            ("wide",65,20,True,True), ("heavy",65,36,False,True),
            ("same-tone",236,18,True,False)
        ]:
            image = scene(desk,width,horizontal)
            if cut:
                image = image[120:1160,88:872]
            assert cv.imwrite(str(path),image)
            for phase,line in zip(("live","photo"),subprocess.check_output([cli,path]).splitlines()):
                result = json.loads(line)
                points = np.float32(result["corners"]).reshape(-1,2)
                area = round(cv.contourArea(points)/image.size, 3) if len(points) else 0
                print(name,phase,result["status"],area)
                if cut or desk==236:
                    ok = result["status"] != "ok" and not len(points)
                else:
                    ok = result["status"] == "ok" and area > .70
                if not ok:
                    errors.append((name,phase))
    assert not errors, errors


if __name__=="__main__":
    check(sys.argv[1],sys.argv[2])
