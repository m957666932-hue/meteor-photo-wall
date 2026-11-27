"""Local preview server for dist/ that never lets the browser cache (so edits show on refresh).

    python3 serve.py [port] [--demo]
"""
import functools
import http.server
import os
import argparse
from pathlib import Path
import runpy
import json
import hmac
import socket
from urllib.parse import urlsplit
from local_import import ImportProblem, LocalLibrary, MAX_BODY


class NoCache(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, library=None, **kwargs):
        self.library = library
        super().__init__(*args, **kwargs)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store, must-revalidate")
        self.send_header("X-Content-Type-Options", "nosniff")
        super().end_headers()

    def _json(self, status, value):
        data = json.dumps(value, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _access(self, write=False):
        host = self.headers.get("Host", "").lower()
        port = self.server.server_port
        permitted = {f"localhost:{port}", f"127.0.0.1:{port}"}
        if port == 80:
            permitted.update({"localhost", "127.0.0.1"})
        if host not in permitted:
            raise ImportProblem("只允许从本机相册页面使用导入功能。", 403)
        origin = self.headers.get("Origin")
        if (origin is not None and origin != f"http://{host}") or self.headers.get("Sec-Fetch-Site") == "cross-site":
            raise ImportProblem("请在本机相册页面中导入照片。", 403)
        if write:
            try:
                valid_token = hmac.compare_digest(self.headers.get("X-Undertow-Token", ""), self.library.token)
            except TypeError:
                valid_token = False
            if origin != f"http://{host}" or not valid_token:
                raise ImportProblem("导入窗口已失效，请关闭后重新打开。", 403)

    def do_GET(self):
        path = urlsplit(self.path).path
        if not path.startswith("/api/"):
            return super().do_GET()
        try:
            self._access()
            if path != "/api/library":
                return self._json(404, {"error": "这个本地功能不存在。"})
            self._json(200, self.library.status())
        except ImportProblem as error:
            self._json(error.status, {"error": str(error)})
        except OSError:
            self._json(500, {"error": "无法读取本地照片库，请检查文件权限。"})

    def do_POST(self):
        if urlsplit(self.path).path != "/api/photos":
            return self._json(404, {"error": "这个本地功能不存在。"})
        try:
            self._access(write=True)
            if self.headers.get("Content-Type", "").split(";", 1)[0].strip().lower() != "application/json":
                raise ImportProblem("请通过照片导入窗口提交图片。", 415)
            if self.headers.get("Transfer-Encoding"):
                raise ImportProblem("不支持这种导入方式。")
            try:
                length = int(self.headers.get("Content-Length", "0"))
            except ValueError as error:
                raise ImportProblem("导入大小信息不正确。") from error
            if not 0 < length <= MAX_BODY:
                raise ImportProblem("本次导入超过32MB，请减少照片数量后重试。", 413)
            self.connection.settimeout(15)
            data = self.rfile.read(length)
            if len(data) != length:
                raise ImportProblem("照片传送未完成，请重新导入。")
            try:
                payload = json.loads(data.decode("utf-8"))
            except (ValueError, UnicodeError) as error:
                raise ImportProblem("导入内容格式不正确。") from error
            self._json(201, self.library.import_batch(payload))
        except ImportProblem as error:
            self._json(error.status, {"error": str(error)})
        except (TimeoutError, socket.timeout):
            self._json(408, {"error": "照片导入超时，请稍后重试。"})
        except OSError:
            self._json(500, {"error": "照片未能保存，请检查本地目录权限或磁盘空间后重试。"})


def create_server(project, port=8766):
    project = Path(project).resolve()
    library = LocalLibrary(project)
    library.initialize_empty_files()
    handler = functools.partial(NoCache, directory=str(project / "dist"), library=library)
    return http.server.ThreadingHTTPServer(("127.0.0.1", port), handler)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("port", nargs="?", type=int, default=8766)
    parser.add_argument("--demo", action="store_true", help="Generate labelled local test cards and print the demo URL")
    args = parser.parse_args()
    project = Path(__file__).resolve().parent
    if args.demo:
        runpy.run_path(str(project / "scripts/create-demo.py"))["create_demo"](project)
    root = os.path.join(project, "dist")
    url = f"http://localhost:{args.port}/" + ("?demo=1" if args.demo else "")
    print(f"Serving {root} at {url}", flush=True)
    try:
        create_server(project, args.port).serve_forever()
    except KeyboardInterrupt:
        print("\nPreview stopped.")
