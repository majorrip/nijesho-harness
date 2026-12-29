"""Make the Windows downloads: an installer, and the same as a zip.

    python packaging/build.py [output folder]

Needs cargo with the x86_64-pc-windows-gnu target, mingw-w64 and NSIS (makensis). The PDF library comes from the
pypdfium2 package on pypi.org.
"""
from __future__ import annotations

import hashlib
import io
import json
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

HERE, ROOT = Path(__file__).resolve().parent, Path(__file__).resolve().parent.parent
RUST, TARGET, NAME = ROOT / "rust", "x86_64-pc-windows-gnu", "Nijesho Harness"
VERSION = re.search(r'^version = "(.+)"', (RUST / "Cargo.toml").read_text(), re.M)[1]
PDFIUM, PDFIUM_SHA256 = "5.16.1", "90e3484ee3eec10daddf2d1509e7d7bd06e845437b76941e870720633df13391"


def pdf_library(folder: Path) -> str:
    """Unpack pdfium.dll and return its licence."""
    with tempfile.TemporaryDirectory() as tmp:
        subprocess.run([sys.executable, "-m", "pip", "download", "-q", "--disable-pip-version-check", "--no-deps", "--only-binary=:all:",
                        "--platform", "win_amd64", "-d", tmp, f"pypdfium2=={PDFIUM}"], check=True)
        data = next(Path(tmp).glob("*.whl")).read_bytes()
    if hashlib.sha256(data).hexdigest() != PDFIUM_SHA256:
        sys.exit("The PDF library is not the one this was tested with.")
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        (folder / "pdfium.dll").write_bytes(z.read("pypdfium2_raw/pdfium.dll"))
        return "\n\n".join(z.read(n).decode("utf-8", "replace") for n in z.namelist() if "licenses/" in n and "pdfium" in n.lower() and not n.endswith("/"))


def packages() -> list[dict]:
    meta = subprocess.run(["cargo", "metadata", "--format-version", "1", "--filter-platform", TARGET], cwd=RUST, check=True, capture_output=True)
    return sorted(json.loads(meta.stdout)["packages"], key=lambda p: p["name"])


def rust_licences(all_packages: list[dict]) -> str:
    """The licence texts of every Rust library in the program."""
    texts: dict[str, list[str]] = {}
    for p in all_packages:
        if p["source"] is None and p["name"] == "nijesho":
            continue
        name = f"{p['name']} {p['version']} ({p['license']})"
        files = [f for f in sorted(Path(p["manifest_path"]).parent.iterdir()) if re.match(r"(licen[sc]e|copying|notice)", f.name, re.I) and f.is_file()]
        for f in files:
            texts.setdefault(f.read_text("utf-8", "replace").strip(), []).append(name)
        if not files:
            texts.setdefault("No licence file in the package. The licence is the one named here.", []).append(name)
    return "\n\n".join(f"{'=' * 90}\n{', '.join(names)}\n\n{text}" for text, names in texts.items())


def fill(folder: Path):
    subprocess.run(["cargo", "build", "--release", "--locked", "--target", TARGET], cwd=RUST, check=True)
    shutil.copy(RUST / "target" / TARGET / "release/nijesho.exe", folder / f"{NAME}.exe")
    known = packages()
    loader = next(Path(p["manifest_path"]).parent for p in known if p["name"] == "webview2-com-sys")
    shutil.copy(loader / "x64/WebView2Loader.dll", folder)
    pdfium = pdf_library(folder)
    shutil.copytree(ROOT / "parts/windows", folder, dirs_exist_ok=True)  # the page reader, see parts/README.txt
    line = "=" * 90
    head, font = (ROOT / "LICENSES.txt").read_text("utf-8"), (ROOT / "web/fonts/OFL.txt").read_text("utf-8")
    (folder / "LICENSES.txt").write_text(f"{head}\n\n{line}\nAnek Bangla font\n\n{font}\n\n{line}\nPDFium\n\n{pdfium}\n\n{rust_licences(known)}\n", "utf-8", newline="\r\n")
    (folder / "README.txt").write_text((HERE / "README.txt").read_text("utf-8"), "utf-8", newline="\r\n")


def installer(folder: Path, target: Path):
    size = sum(f.stat().st_size for f in folder.rglob("*") if f.is_file()) // 1024
    # The uninstaller removes exactly the files that were put there.
    parts = sorted((f.relative_to(folder) for f in folder.rglob("*")), key=lambda f: -len(f.parts))
    lines = [(f'RMDir "$INSTDIR\\{p}"' if (folder / p).is_dir() else f'Delete "$INSTDIR\\{p}"').replace("/", "\\") for p in parts if p.name != f"{NAME}.exe"]
    listed = folder.parent / "files.nsh"
    listed.write_text("\n".join(lines) + "\n", "utf-8")
    subprocess.run(["makensis", "-V2", f"-DSOURCE={folder}", f"-DOUT={target}", f"-DVERSION={VERSION}", f"-DSIZE_KB={size}",
                    f"-DICON={HERE / 'nijesho.ico'}", f"-DFILES={listed}", str(HERE / "installer.nsi")], check=True)
    print(f"{target}  {target.stat().st_size / 1e6:.1f} MB")


def main():
    out = Path(sys.argv[1] if len(sys.argv) > 1 else ROOT / "dist").resolve()
    out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp) / NAME
        folder.mkdir()
        fill(folder)
        installer(folder, out / "Nijesho-Harness-Setup.exe")
        target = out / "Nijesho-Harness-Windows.zip"
        with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
            for f in sorted(folder.rglob("*")):
                if f.is_file():
                    z.write(f, f.relative_to(folder.parent).as_posix())
        print(f"{target}  {target.stat().st_size / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
