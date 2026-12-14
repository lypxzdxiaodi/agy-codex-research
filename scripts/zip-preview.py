"""Deterministic, uncompressed ZIP of an uninstalled preview bundle."""
import hashlib
import pathlib
import sys
import zipfile

def package(source, destination):
    source = pathlib.Path(source)
    destination = pathlib.Path(destination)
    if not source.is_dir() or source.is_symlink() or destination.exists():
        raise ValueError("Expected ordinary bundle directory and new ZIP")
    files = []
    for p in source.rglob("*"):
        if p.is_symlink() or not (p.is_file() or p.is_dir()):
            raise ValueError("Unsupported bundle entry: " + str(p))
        if p.is_file():
            files.append(p)
    with zipfile.ZipFile(destination, "x", compression=zipfile.ZIP_STORED, allowZip64=False) as archive:
        for p in sorted(files, key=lambda q: q.relative_to(source).as_posix()):
            name = p.relative_to(source).as_posix()
            info = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            archive.writestr(info, p.read_bytes())
    digest = hashlib.sha256(destination.read_bytes()).hexdigest()
    return digest

if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("Usage: zip-preview.py BUNDLE NEW_ZIP")
    print(package(sys.argv[1], sys.argv[2]))
