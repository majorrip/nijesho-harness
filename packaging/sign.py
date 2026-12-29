"""Make the files for an update, signed with our own key.

    python packaging/sign.py keys KEY_FOLDER                  make the two keys, once for the whole life of the app
    python packaging/sign.py update KEY_FILE dist "News" ...  sign dist/Nijesho-Harness-Setup.exe

The second makes two files in dist: Nijesho-Harness-<version>.nijesho, which people can also bring on a USB stick, and
"latest", which the app asks for. Put both at the address in packaging/update-address.txt.

Whoever has a key file can make updates that every installed app accepts. Keep it off the internet, and keep a copy. If
both keys are lost, installed apps can never be updated again. rust/src/update.rs reads these files.
"""
import base64
import hashlib
import json
import re
import sys
from pathlib import Path

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

HERE = Path(__file__).resolve().parent


def keys(folder: Path):
    listed = HERE / "update-keys.txt"
    if listed.exists():
        sys.exit("There are keys already. New ones would lock out every app that is installed.")
    folder.mkdir(parents=True, exist_ok=True)
    lines = []
    for name in ["first", "spare"]:
        key = Ed25519PrivateKey.generate()
        with open(folder / f"nijesho-update-{name}.key", "x") as f:
            f.write(base64.b64encode(key.private_bytes_raw()).decode() + "\n")
        (folder / f"nijesho-update-{name}.key").chmod(0o600)
        lines.append(f"{base64.b64encode(key.public_key().public_bytes_raw()).decode()}  # {name}")
    listed.write_text("\n".join(lines) + "\n")


def update(key: bytes, version: str, installer: bytes, news: list[str], out: Path) -> Path:
    name = f"Nijesho-Harness-{version}.nijesho"
    text = json.dumps({"version": version, "size": len(installer), "sha256": hashlib.sha256(installer).hexdigest(), "file": name, "news": news}, ensure_ascii=False).encode()
    signature = base64.b64encode(Ed25519PrivateKey.from_private_bytes(key).sign(text))
    head = b"NIJESHO UPDATE 1\n" + signature + b"\n" + text + b"\n"
    (out / "latest").write_bytes(head)
    (out / name).write_bytes(head + installer)
    return out / name


def main():
    match sys.argv[1:]:
        case ["keys", folder]:
            keys(Path(folder))
        case ["update", key, dist, *news]:
            version = re.search(r'^version = "(.+)"', (HERE.parent / "rust/Cargo.toml").read_text(), re.M)[1]
            print(update(base64.b64decode(Path(key).read_text()), version, (Path(dist) / "Nijesho-Harness-Setup.exe").read_bytes(), news, Path(dist)))
        case _:
            sys.exit(__doc__)


if __name__ == "__main__":
    main()
