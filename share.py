"""Key-protected album viewing and photo importing on the same Wi-Fi.

    python share.py [port] --host 192.168.1.10

The original loopback service remains separate; imports reuse its local library.
"""
import argparse
import functools
import hmac
import http.server
import ipaddress
import json
import mimetypes
from pathlib import Path
import re
import secrets
import shutil
import time
from urllib.parse import unquote, urlsplit
from local_import import ImportProblem, LocalLibrary
from serve import NoCache


KEY_PATTERN = re.compile(r"[A-Za-z0-9_-]{32,128}\Z")
LAN_NETWORKS = tuple(ipaddress.ip_network(value) for value in (
    "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "127.0.0.0/8",
))


def get_access_key(project):
    """Create a stable local link without replacing an existing access key."""
    project = Path(project).resolve()
    work = project / "work"
    work.mkdir(exist_ok=True)
    if not work.resolve().is_relative_to(project):
        raise ValueError("The viewer work directory must remain inside this project.")
    key_path = work / "ipad-access-key"
    if key_path.is_symlink():
        raise ValueError("The viewer access key must be a regular local file.")
    key = secrets.token_urlsafe(24)
    try:
        with key_path.open("x", encoding="ascii") as stream:
            stream.write(key + "\n")
    except FileExistsError:
        # A simultaneous first launch may still be writing its exclusive file.
        for attempt in range(10):
            try:
                key = key_path.read_text(encoding="ascii").strip()
            except UnicodeError as error:
                raise ValueError("The existing viewer access key is invalid.") from error
            if key or attempt == 9:
                break
            time.sleep(0.02)
    if not KEY_PATTERN.fullmatch(key):
        raise ValueError("The existing viewer access key is invalid.")
    return key


def validate_host(host):
    try:
        address = ipaddress.IPv4Address(host)
    except ipaddress.AddressValueError as error:
        raise ValueError("Use the computer's private IPv4 Wi-Fi address.") from error
    if not any(address in network for network in LAN_NETWORKS):
        raise ValueError("The viewer may bind only to a private LAN or loopback IPv4 address.")
    return str(address)


def viewer_index(source):
    # These are the existing code-owned index files, never user photo metadata.
    if not re.search(r"<body\b", source, re.IGNORECASE):
        raise ValueError("The viewer index has no body element.")
    source = re.sub(r"<body\b([^>]*)>", r'<body data-viewer="shared"\1>', source, count=1, flags=re.IGNORECASE)
    source = source.replace("照片只保存在这台电脑。", "照片保存在相册电脑上。")
    link = '<link rel="stylesheet" href="./viewer.css">'
    if not re.search(r"</head\s*>", source, re.IGNORECASE):
        raise ValueError("The viewer index has no head element.")
    return re.sub(r"</head\s*>", link + "\n</head>", source, count=1, flags=re.IGNORECASE).encode("utf-8")


class ShareViewer(NoCache):
    def __init__(self, *args, root, access_key, library, **kwargs):
        self.root = root
        self.access_key = access_key
        super().__init__(*args, directory=str(root), library=library, **kwargs)

    def log_message(self, *args):
        # Request paths contain the private link key: do not put them in logs.
        pass

    def end_headers(self):
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        super().end_headers()

    def _access(self, write=False):
        host = self.headers.get("Host", "").lower()
        expected_host = f"{self.server.server_address[0]}:{self.server.server_port}"
        if host != expected_host:
            raise ImportProblem("请从当前 iPad 相册链接打开导入功能。", 403)
        origin = self.headers.get("Origin")
        expected_origin = f"http://{expected_host}"
        if (origin is not None and origin != expected_origin) or self.headers.get("Sec-Fetch-Site") == "cross-site":
            raise ImportProblem("请在相册页面中导入照片。", 403)
        if write:
            try:
                valid_token = hmac.compare_digest(self.headers.get("X-Undertow-Token", ""), self.library.token)
            except TypeError:
                valid_token = False
            if origin != expected_origin or not valid_token:
                raise ImportProblem("导入窗口已失效，请关闭后重新打开。", 403)

    def _json(self, status, value):
        if self.command == "HEAD":
            body = json.dumps(value, ensure_ascii=False).encode("utf-8")
            self._headers(status, len(body), "application/json; charset=utf-8")
            return
        if self.command == "POST" and status in (403, 415):
            # These early rejections happen before NoCache reads the JSON body.
            self._discard_small_body()
        return NoCache._json(self, status, value)

    def _headers(self, status, length, content_type="text/plain; charset=utf-8", **extra):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(length))
        for name, value in extra.items():
            self.send_header(name, value)
        self.end_headers()

    def _plain(self, status, text):
        body = text.encode("utf-8")
        self._headers(status, len(body))
        if self.command != "HEAD":
            self.wfile.write(body)

    def _path(self):
        try:
            raw = urlsplit(self.path).path
            if re.search(r"%(?![0-9a-fA-F]{2})", raw):
                return None
            decoded = unquote(raw, errors="strict")
        except (ValueError, UnicodeError):
            return None
        if not decoded.startswith("/") or "\\" in decoded or ":" in decoded or "\x00" in decoded:
            return None
        parts = decoded[1:].split("/")
        if not parts or not hmac.compare_digest(parts[0].encode("utf-8"), self.access_key.encode("ascii")):
            return None
        relative = parts[1:]
        if not relative:
            return "redirect"
        if any(part.startswith(".") for part in relative if part):
            return None
        if relative in (["api", "library"], ["api", "photos"]):
            return "/" + "/".join(relative)
        if any(part.lower() == "api" for part in relative):
            return None
        if relative == [""]:
            relative = ["index.html"]
        target = self.root.joinpath(*relative).resolve()
        if not target.is_relative_to(self.root) or not target.is_file():
            return None
        return target

    def _serve(self):
        try:
            target = self._path()
            if target is None:
                return self._plain(404, "This album link is unavailable.")
            if target == "redirect":
                self._headers(303, 0, **{"Location": f"/{self.access_key}/?intro=off"})
                return
            if isinstance(target, str) and target.startswith("/api/"):
                original = self.path
                try:
                    self.path = target
                    return NoCache.do_GET(self)
                finally:
                    self.path = original
            if target.suffix.lower() in {".html", ".htm"}:
                body = viewer_index(target.read_text(encoding="utf-8"))
                self._headers(200, len(body), "text/html; charset=utf-8")
                if self.command != "HEAD":
                    self.wfile.write(body)
                return
            content_type = {
                ".js": "text/javascript; charset=utf-8",
                ".css": "text/css; charset=utf-8",
                ".json": "application/json; charset=utf-8",
            }.get(target.suffix.lower()) or mimetypes.guess_type(target.name)[0] or "application/octet-stream"
            with target.open("rb") as stream:
                self._headers(200, target.stat().st_size, content_type)
                if self.command != "HEAD":
                    shutil.copyfileobj(stream, self.wfile)
        except (OSError, UnicodeError, ValueError):
            self._plain(404, "This album file is unavailable.")

    def do_GET(self):
        self._serve()

    def do_HEAD(self):
        self._serve()

    def _discard_small_body(self):
        # Drain a small ordinary JSON body before closing so Windows can deliver
        # the 405 response instead of resetting a socket with unread request data.
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if 0 < length <= 4096 and not self.headers.get("Transfer-Encoding"):
                self.connection.settimeout(1)
                self.rfile.read(length)
        except (OSError, ValueError):
            pass

    def _unsupported(self, status=405):
        self._discard_small_body()
        self.close_connection = True
        self._plain(status, "This album operation is unavailable.")

    def do_POST(self):
        if self._path() != "/api/photos":
            return self._unsupported(404)
        original = self.path
        try:
            self.path = "/api/photos"
            return NoCache.do_POST(self)
        finally:
            self.path = original

    do_PUT = do_PATCH = do_DELETE = do_OPTIONS = do_TRACE = do_CONNECT = _unsupported


def create_share_server(project, port=8768, host="127.0.0.1"):
    project = Path(project).resolve()
    root = (project / "dist").resolve()
    if not root.is_relative_to(project) or not (root / "index.html").is_file():
        raise ValueError("The album dist/index.html is unavailable.")
    host = validate_host(host)
    key = get_access_key(project)
    library = LocalLibrary(project)
    library.initialize_empty_files()
    handler = functools.partial(ShareViewer, root=root, access_key=key, library=library)
    server = http.server.ThreadingHTTPServer((host, port), handler)
    server.access_key = key
    server.viewer_url = f"http://{host}:{server.server_port}/{key}/?intro=off"
    return server


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("port", nargs="?", type=int, default=8768)
    parser.add_argument("--host", default="127.0.0.1")
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error("port must be between 1 and 65535")
    try:
        server = create_share_server(Path(__file__).resolve().parent, args.port, args.host)
    except (OSError, ValueError) as error:
        parser.error(str(error))
    print(server.viewer_url, flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
