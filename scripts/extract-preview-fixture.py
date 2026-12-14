"""CI-only extraction of the exact candidate artifact, after checksum validation."""
import hashlib
import json
import os
import pathlib
import sys
import zipfile

base, dest = map(pathlib.Path, sys.argv[1:])
name = "agy-codex-research-0.3.0-preview.1.zip"
expected = (base / "SHA256SUMS").read_text(encoding="utf-8").split()
if len(expected) != 2 or expected[1] != name:
    raise ValueError("Unexpected checksum manifest")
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
if build["sourceCommit"] != os.environ["GITHUB_SHA"] or build["version"] != "0.3.0-preview.1":
    raise ValueError("Artifact does not match exact CI commit")
print("Verified exact candidate SHA-256:", expected[0])
