"""Replay synthetic camera sequences and supplied frames through the native tracker."""
import argparse
import json
from pathlib import Path
import shlex
import subprocess
from tempfile import TemporaryDirectory
from time import perf_counter

import cv2 as cv
import numpy as np

from outer_page import scene


def replay(cli, paths, timestamps=None, reference=None, adb=None):
    ticks = timestamps or [125 * i for i in range(len(paths))]
    remote = "/data/local/tmp/examreader017"
    if adb:
        assert not reference
        unique = list(dict.fromkeys(paths))
        subprocess.run([adb,"push",*unique,remote+"/"],check=True,capture_output=True)
        command = [adb,"shell","-T",f"LD_LIBRARY_PATH={remote} {remote}/a36-scan --track"]
        samples = "".join(f"{tick} {remote}/{path.name}\n" for tick,path in zip(ticks,paths))
    else:
        command = [cli, "--track"] + ([reference] if reference else [])
        samples = "".join(f"{tick} {path}\n" for tick,path in zip(ticks,paths))
    start = perf_counter()
    try:
        results = [json.loads(line) for line in
                   subprocess.check_output(command, input=samples, text=True).splitlines()]
    finally:
        if adb:
            subprocess.run([adb,"shell","rm "+" ".join(shlex.quote(remote+"/"+p.name) for p in unique)],
                           check=True,capture_output=True)
    return results, (perf_counter()-start)*1000/len(paths)


def test(cli, directory, photos, adb):
    clean = scene(65, 12, False)
    pale = scene(202, 12, False)
    empty = np.full_like(clean, 65)
    question = scene(65, 20, True)[120:1160, 88:872]
    question = cv.resize(question, (960, 1280))
    # A moving shadow removes the contrast along one edge only.
    shadow = clean.copy()
    # Let a shadow blend the first 55 pixels of paper into the desk.
    # Use a gradual falloff so the end of the shadow has no sharp edge.
    for y in range(68,205):
        weight = np.clip((y-122)/82,0,1)
        shadow[y,75:885] = 65 + weight*(clean[y,75:885].astype(float)-65)
    with TemporaryDirectory(dir=directory) as tmp:
        def save(name, image):
            path = Path(tmp) / f"{name}.png"
            assert cv.imwrite(str(path), image)
            return path

        def move(image, index):
            return cv.warpAffine(image, np.float32([[1,0,index*3],[0,1,index]]),
                                 image.shape[::-1], borderValue=65)

        dark = save("dark", clean)
        light = save("light", pale)
        shadow_path = save("shadow", shadow)
        no_page = save("empty", empty)
        box = save("question", question)
        oob = save("out-of-bounds", cv.warpAffine(clean, np.float32([[1,0,-120],[0,1,0]]),
                                                 clean.shape[::-1], borderValue=65))
        moved = [save(f"move{i}", move(clean, i)) for i in range(1, 11)]
        cases = {
            "dark": [dark]*10, "light": [light]*10,
            "same-tone": [save("same-tone",scene(236,18,True))]*8,
            "motion": [dark]+moved,
            "shadow": [dark,dark,shadow_path,shadow_path,dark,dark],
            "exit": [dark,dark,no_page,no_page,dark,dark],
            "clip": [dark,dark,oob,oob,dark,dark],
            "box": [box]*10, "box-after-page": [dark,dark]+[box]*6,
            "expired": [dark,shadow_path,shadow_path,shadow_path,shadow_path],
        }
        if photos:
            for i in (1,2):
                path = photos / f"dolu{i}.png"
                cases[f"real{i}"] = [path]*9
        for key, paths in cases.items():
            reference = None
            if key.startswith("real"):
                reference = Path(tmp) / f"{key}-reference.jpg"
                blank = photos / f"bos{key[-1]}.png"
                subprocess.check_output([cli, blank, "-", reference])
            results, avg_ms = replay(cli, paths, reference=reference, adb=adb)
            states = [r["status"] for r in results]
            valid = [bool(r["corners"]) for r in results]
            losses = sum(was and not is_now for was, is_now in zip(valid, valid[1:]))
            print(key, f"first_ms={125*states.index('ok') if 'ok' in states else '-'}",
                  f"losses={losses} wall_ms_per_frame={avg_ms:.0f}", ",".join(states))
            if key in ("dark","light","motion","real1","real2"):
                assert states == ["ok"]*len(paths), (key, states)
                if key=="motion":
                    for i, frame in enumerate(results):
                        points=np.array(frame["corners"]).reshape(-1,2)
                        np.testing.assert_allclose(points[0],[75+3*i,68+i],atol=8)
            elif key in ("exit","clip"):
                assert not valid[2] and not valid[3] and states[4]=="ok", (key, states)
            elif key in ("box","same-tone"):
                assert not any(valid) and "ok" not in states, states
            elif key=="box-after-page":
                assert "ok" not in states[2:] and not valid[-1], states
            elif key=="shadow":
                assert states[2:4]==["holding","holding"] and states[4]=="ok", states
            elif key=="expired":
                assert not valid[-1], states
        delayed, _ = replay(cli, [dark,shadow_path], [0,700], adb=adb)
        assert delayed[1]["status"]!="holding"


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("cli",type=Path)
    parser.add_argument("directory",type=Path)
    parser.add_argument("--photos",type=Path)
    parser.add_argument("--adb",type=Path)
    args=parser.parse_args()
    if args.adb and args.photos:
        parser.error("Device replay transfers synthetic fixtures only.")
    test(args.cli,args.directory,args.photos,args.adb)
