"""Encrypt private trip JSON files into the app, then export the static site to docs/.
Usage: TRIP_PASS=... python3 tools/build.py"""
import base64, json, os, pathlib, secrets, subprocess, sys
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
from cryptography.hazmat.primitives import hashes

ROOT = pathlib.Path(__file__).resolve().parents[1]
ITER = 600_000
pw = os.environ["TRIP_PASS"].encode()
out = ROOT / "app" / "trips"; out.mkdir(exist_ok=True)
for g in sorted((ROOT / "private").glob("*.py")):   # regenerate trip JSON from its source first
    subprocess.run([sys.executable, str(g)], check=True)
for f in sorted((ROOT / "private").glob("*.json")):
    salt, iv = secrets.token_bytes(16), secrets.token_bytes(12)
    key = PBKDF2HMAC(hashes.SHA256(), 32, salt, ITER).derive(pw)
    ct = AESGCM(key).encrypt(iv, f.read_bytes(), None)
    enc = {k: base64.b64encode(v).decode() for k, v in dict(salt=salt, iv=iv, ct=ct).items()}
    enc["iter"] = ITER
    (out / f"{f.stem}.enc.json").write_text(json.dumps(enc))
    print("encrypted", f.name)
subprocess.run(["shinylive", "export", str(ROOT / "app"), str(ROOT / "docs")], check=True)
(ROOT / "docs" / ".nojekyll").touch()
subprocess.run([sys.executable, str(ROOT / "tools" / "patch_site.py"), str(ROOT / "docs")], check=True)
subprocess.run([sys.executable, str(ROOT / "tools" / "fetch_ocr.py"), str(ROOT / "docs")], check=True)
