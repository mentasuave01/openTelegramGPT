"""Create the source-only desktop installer ZIP and its SHA-256 checksum."""
import hashlib
import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
PACKAGE = json.loads((ROOT / "package.json").read_text())
PLUGIN = Path("plugins/open-telegram-gpt")
MANIFEST = PLUGIN / "plugin.json"


def main():
    version = PACKAGE["version"]
    if json.loads((ROOT / MANIFEST).read_text())["version"] != version:
        raise ValueError("The package and plugin manifest must have the same release version.")
    files = {}
    for name in ["LICENSE", "README.md", "package.json", "bun.lock", "docs/workspace.md",
                 MANIFEST, PLUGIN / "mcp.json", PLUGIN / "skills/telegram/SKILL.md"]:
        files[str(Path(name).as_posix())] = (ROOT / name).read_bytes()
    for source in sorted((ROOT / "src").rglob("*.ts")):
        files[source.relative_to(ROOT).as_posix()] = source.read_bytes()
    for name in ["Install.command", "install.sh", "Install.cmd", "install.ps1",
                 "BUN_VERSION", "SHA256SUMS-bun.txt"]:
        files[name] = (ROOT / "packaging" / name).read_bytes()
    files["Install.cmd"] = files["Install.cmd"].replace(b"\r\n", b"\n").replace(b"\n", b"\r\n")
    files["VERSION"] = (version + "\n").encode()
    out = ROOT / "release"
    out.mkdir(exist_ok=True)
    archive_path = out / "openTelegramGPT-installer.zip"
    with ZipFile(archive_path, "w") as archive:
        for name, data in sorted(files.items()):
            entry = ZipInfo("openTelegramGPT/" + name)
            entry.create_system = 3
            mode = 0o100755 if name in ("Install.command", "install.sh") else 0o100644
            entry.external_attr = mode << 16
            entry.compress_type = ZIP_DEFLATED
            archive.writestr(entry, data)
    digest = hashlib.sha256(archive_path.read_bytes()).hexdigest()
    (out / "SHA256SUMS.txt").write_text(f"{digest}  {archive_path.name}\n")
    print(f"{archive_path.name}  v{version}  SHA-256 {digest}")


if __name__ == "__main__":
    main()
