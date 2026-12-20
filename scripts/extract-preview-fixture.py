"""CI-only extraction of the exact candidate artifact, after checksum validation."""
import hashlib
import json
import os
import pathlib
import sys
import zipfile

if len(sys.argv) not in (3, 4) or (len(sys.argv) == 4 and sys.argv[3] != "--baseline"):
    raise ValueError("Expected source, destination and optional --baseline")
base, dest = map(pathlib.Path, sys.argv[1:3])
baseline = len(sys.argv) == 4
version = "0.3.0-preview.1" if baseline else "0.3.0-preview.10"
commit = "699e59d2ef5ed7d725543113daefa9ae81fc1003" if baseline else os.environ["GITHUB_SHA"]
name = f"agy-codex-research-{version}.zip"
expected = (base / "SHA256SUMS").read_text(encoding="utf-8").split()
if len(expected) != 2 or expected[1] != name:
    raise ValueError("Unexpected checksum manifest")
if baseline and expected[0] != "9997ebc086de04620cbc59da52dc2d21349a109e7d7f924bec9ee96260668260":
    raise ValueError("Baseline is not the delivered ZIP")
archive = base / name
if hashlib.sha256(archive.read_bytes()).hexdigest() != expected[0]:
    raise ValueError("Artifact SHA-256 mismatch")
dest.mkdir(exist_ok=False)
with zipfile.ZipFile(archive) as z:
    seen = set()
    for entry in z.infolist():
        p = pathlib.PurePosixPath(entry.filename)
        if p.is_absolute() or any(s in ("", ".", "..") for s in p.parts) or "\\" in entry.filename or ":" in entry.filename:
            raise ValueError("Unsafe package path")
        key = entry.filename.lower()
        if key in seen or entry.is_dir() or (entry.external_attr >> 16) != 0o100644:
            raise ValueError("Unexpected archive entry")
        seen.add(key)
    z.extractall(dest)
build = json.loads((dest / "BUILD.json").read_text(encoding="utf-8"))
if build["sourceCommit"] != commit or build["version"] != version:
    raise ValueError("Artifact does not match exact CI commit")
print("Verified exact candidate SHA-256:", expected[0])
