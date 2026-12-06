"""Run on disposable CI machines: this registers the actual personal marketplace."""
import base64
import json
import os
from pathlib import Path
from queue import Queue
import subprocess
import tempfile
from threading import Thread
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]


def run_installer():
    with tempfile.TemporaryDirectory(prefix="Open Telegram installer ") as directory:
        with ZipFile(ROOT / "release/openTelegramGPT-installer.zip") as archive:
            archive.extractall(directory)
        checkout = Path(directory) / "openTelegramGPT"
        if os.name == "nt":
            command = ["cmd.exe", "/d", "/c", "Install.cmd", "--no-pause"]
        else:
            command = ["bash", "install.sh"]
        for _ in range(2):
            subprocess.run(command, cwd=checkout, stdin=subprocess.DEVNULL, check=True, timeout=210)


def test_installed_server():
    catalog = json.loads((Path.home() / ".agents/plugins/marketplace.json").read_text())
    matches = [entry for entry in catalog["plugins"] if entry["name"] == "open-telegram-gpt"]
    assert len(matches) == 1, "Expected one marketplace entry after two installs"
    plugin = Path.home() / matches[0]["source"]["path"]
    manifest = json.loads((plugin / "plugin.json").read_text())
    assert manifest["extensions"]["com.openai"]["interface"]["displayName"] == "openTelegramGPT"
    config = json.loads((plugin / "mcp.json").read_text())["mcpServers"]["telegram"]
    expand = lambda value: value.replace("${PLUGIN_ROOT}", str(plugin))
    command = [expand(config["command"]), *(expand(arg) for arg in config["args"])]
    assert Path(command[0]).is_absolute(), "ChatGPT needs the stable runtime path"
    with tempfile.TemporaryDirectory() as directory:
        # Synthetic session for MCP discovery. No Telegram method is called.
        session = bytes([2, 0, 9]) + b"127.0.0.1" + bytes([1, 187]) + bytes([7]) * 256
        account = Path(directory) / "account.json"
        account.write_text(json.dumps({"apiId": 1234, "apiHash": "0" * 32,
                                      "session": "1" + base64.b64encode(session).decode()}))
        account.chmod(0o600)
        env = {**os.environ, "OPENTELEGRAMGPT_HOME": directory}
        with subprocess.Popen(command, cwd=expand(config.get("cwd", str(plugin))), env=env,
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as server:
            output = Queue()
            def read_lines():
                for line in server.stdout:
                    output.put(line)
                output.put(None)
            Thread(target=read_lines, daemon=True).start()
            def send(message):
                server.stdin.write(json.dumps({"jsonrpc": "2.0", **message}) + "\n")
                server.stdin.flush()
            def response(expected_id):
                while True:
                    line = output.get(timeout=15)
                    assert line is not None, "MCP server exited before answering"
                    message = json.loads(line)
                    if message.get("id") == expected_id:
                        return message["result"]
            try:
                send({"id": 1, "method": "initialize", "params": {
                    "protocolVersion": "2025-11-25", "capabilities": {},
                    "clientInfo": {"name": "installer-check", "version": "1"}}})
                info = response(1)["serverInfo"]
                assert info["name"] == info["title"] == "openTelegramGPT"
                assert info["version"] == manifest["version"]
                send({"method": "notifications/initialized"})
                send({"id": 2, "method": "tools/list", "params": {}})
                names = sorted(t["name"] for t in response(2)["tools"])
                assert names == ["list_chats", "read_messages", "reply_to_message", "send_message"], names
            finally:
                server.stdin.close()
                try:
                    server.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    server.kill()


if __name__ == "__main__":
    if os.environ.get("GITHUB_ACTIONS") != "true":
        raise SystemExit("Run this check on a disposable GitHub Actions runner.")
    run_installer()
    test_installed_server()
    print("Reinstallation and all four installed MCP tools verified.")
