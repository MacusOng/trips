"""Copy the on-device receipt reader (Tesseract.js, English model) into <site>/ocr/.
Usage: python3 tools/fetch_ocr.py <export dir>   (needs npm; run after `shinylive export`)
Served from the site itself (same origin), so it works inside the app and is cached for offline use."""
import pathlib, shutil, subprocess, sys, tarfile, tempfile

PKGS = ["tesseract.js@5.1.1", "tesseract.js-core@5.1.1", "@tesseract.js-data/eng@1.0.0"]
site = pathlib.Path(sys.argv[1]); out = site / "ocr"; out.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory() as tmp:
    tmp = pathlib.Path(tmp)
    subprocess.run(["npm", "pack", "--silent", *PKGS], cwd=tmp, check=True, stdout=subprocess.DEVNULL)
    for tgz in tmp.glob("*.tgz"):
        d = tmp / tgz.stem; d.mkdir()
        with tarfile.open(tgz) as t:
            t.extractall(d, filter="data")
    def one(pattern):
        return next(tmp.glob(pattern))
    shutil.copy(one("tesseract.js-5*/package/dist/tesseract.min.js"), out)
    shutil.copy(one("tesseract.js-5*/package/dist/worker.min.js"), out)
    for f in ["tesseract-core-simd-lstm.wasm.js", "tesseract-core-lstm.wasm.js"]:
        shutil.copy(one(f"tesseract.js-core-*/package/{f}"), out)
    shutil.copy(one("tesseract.js-data-eng-*/package/4.0.0_best_int/eng.traineddata.gz"), out)
print("ocr ->", out, sorted(p.name for p in out.iterdir()))
