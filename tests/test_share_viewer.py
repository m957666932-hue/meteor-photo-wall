"""Key-protected iPad viewing/import checks using isolated synthetic files."""
import base64
import http.client
import importlib.util
import json
from pathlib import Path
import tempfile
import threading
import socket
import subprocess
import sys
import time
import unittest
from unittest.mock import patch


PROJECT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PROJECT))
SPEC = importlib.util.spec_from_file_location("undertow_share", PROJECT / "share.py")
SHARE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(SHARE)
PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1sAAAAASUVORK5CYII=")


class ShareViewerTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="undertow-share-test-")
        self.root = Path(self.temp.name)
        dist = self.root / "dist"
        (dist / "js").mkdir(parents=True)
        (dist / "assets" / "photos").mkdir(parents=True)
        (dist / "index.html").write_text('<!doctype html><html><head><title>LOCAL TEST</title></head><body><canvas id="stream"></canvas></body></html>', encoding="utf-8")
        (dist / "viewer.css").write_text('body[data-viewer="shared"] { color: white; }', encoding="utf-8")
        (dist / "js" / "app.js").write_text('// SYNTHETIC TEST ONLY', encoding="utf-8")
        (dist / "assets" / "photos" / "test.png").write_bytes(b"LOCAL TEST IMAGE")
        (dist / ".secret").write_text("UNEXPOSED", encoding="utf-8")
        (dist / "photos.json").write_text('{"photos":[]}', encoding="utf-8")
        (dist / "stories.json").write_text('{"journal":[],"stories":[]}', encoding="utf-8")
        (self.root / "outside-secret.txt").write_text("OUTSIDE DIST", encoding="utf-8")
        self.server = SHARE.create_share_server(self.root, 0)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.prefix = "/" + self.server.access_key

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=3)
        self.temp.cleanup()

    def request(self, path, method="GET", body=None, headers=None):
        connection = http.client.HTTPConnection("127.0.0.1", self.server.server_port, timeout=3)
        try:
            connection.request(method, path, body=body, headers=headers or {})
            response = connection.getresponse()
            return response.status, dict(response.getheaders()), response.read()
        finally:
            connection.close()

    def test_private_namespace_required_for_index_and_assets(self):
        for path in ("/", "/index.html", "/assets/photos/test.png", "/wrong-key/", "/api/library", "/%E4%BD%A0/", "/%invalid/"):
            with self.subTest(path=path):
                status, _, body = self.request(path)
                self.assertEqual(status, 404)
                self.assertNotIn(self.server.access_key.encode(), body)
        self.assertEqual(self.request(self.prefix + "/")[0], 200)

    def test_index_injection_headers_and_explicit_index(self):
        for path in (self.prefix + "/?intro=off", self.prefix + "/index.html"):
            status, headers, body = self.request(path)
            self.assertEqual(status, 200)
            self.assertIn(b'<body data-viewer="shared">', body)
            self.assertIn(b'href="./viewer.css"', body)
            self.assertEqual(headers["Referrer-Policy"], "no-referrer")
            self.assertEqual(headers["X-Content-Type-Options"], "nosniff")
            self.assertEqual(headers["Cross-Origin-Resource-Policy"], "same-origin")
            self.assertIn("no-store", headers["Cache-Control"])
            self.assertEqual(int(headers["Content-Length"]), len(body))
        self.assertNotIn('data-viewer', (self.root / "dist" / "index.html").read_text())

    def test_canonical_directory_redirect_keeps_relative_asset_urls(self):
        status, headers, body = self.request(self.prefix)
        self.assertEqual(status, 303)
        self.assertEqual(headers["Location"], self.prefix + "/?intro=off")
        self.assertEqual(body, b"")

    def test_assets_and_head_use_real_content_types_without_writes(self):
        status, headers, body = self.request(self.prefix + "/js/app.js?v=test")
        self.assertEqual(status, 200)
        self.assertTrue(headers["Content-Type"].startswith("text/javascript"))
        self.assertEqual(body, b"// SYNTHETIC TEST ONLY")
        status, headers, body = self.request(self.prefix + "/assets/photos/test.png", "HEAD")
        self.assertEqual(status, 200)
        self.assertEqual(headers["Content-Type"], "image/png")
        self.assertEqual(int(headers["Content-Length"]), len(b"LOCAL TEST IMAGE"))
        self.assertEqual(body, b"")
        self.assertEqual(self.request(self.prefix + "/viewer.css")[0], 200)

    def test_traversal_encoded_windows_paths_and_dotfiles_are_blocked(self):
        for path in ("../outside-secret.txt", "%2e%2e/outside-secret.txt", "%2E%2E%2Foutside-secret.txt", "%252e%252e/outside-secret.txt", "assets/%2e%2e/%2e%2e/../outside-secret.txt", "assets%5c..%5c..%5coutside-secret.txt", "C:%5cWindows%5cwin.ini", ".secret", "%2esecret", "assets/%00/test.png", "assets/%ZZ/test.png"):
            with self.subTest(path=path):
                status, _, body = self.request(self.prefix + "/" + path)
                self.assertEqual(status, 404)
                self.assertNotIn(b"OUTSIDE DIST", body)

    def test_symlinks_cannot_escape_dist(self):
        link = self.root / "dist" / "escape.txt"
        try:
            link.symlink_to(self.root / "outside-secret.txt")
        except (OSError, NotImplementedError):
            self.skipTest("This Windows account cannot create symlinks.")
        self.assertEqual(self.request(self.prefix + "/escape.txt")[0], 404)

    def test_canonical_file_resolution_outside_root_is_blocked(self):
        # Exercise the same boundary even on Windows accounts without symlink rights.
        indirect = self.root / "dist" / "indirect.txt"
        indirect.write_text("INSIDE DIST", encoding="utf-8")
        original = Path.resolve
        outside = self.root / "outside-secret.txt"

        def resolve(path, *args, **kwargs):
            return outside if path == indirect else original(path, *args, **kwargs)

        with patch.object(Path, "resolve", resolve):
            status, _, body = self.request(self.prefix + "/indirect.txt")
        self.assertEqual(status, 404)
        self.assertNotIn(b"OUTSIDE DIST", body)

    def test_directory_listing_and_unsupported_operations_are_unavailable(self):
        for path in ("assets/", "assets/photos/", "js/", "api/photos", "api/unknown"):
            with self.subTest(path=path):
                self.assertEqual(self.request(self.prefix + "/" + path)[0], 404)
        before = (self.root / "dist" / "index.html").read_bytes()
        for method in ("PUT", "PATCH", "DELETE", "OPTIONS", "TRACE", "CONNECT"):
            with self.subTest(method=method):
                self.assertEqual(self.request(self.prefix + "/api/photos", method, b"{}" if method in {"POST", "PUT", "PATCH"} else None)[0], 405)
        self.assertEqual((self.root / "dist" / "index.html").read_bytes(), before)

    def library_state(self):
        status, _, body = self.request(self.prefix + "/api/library")
        self.assertEqual(status, 200)
        return json.loads(body)

    def import_payload(self, state):
        return {"revision": state["revision"], "newLibrary": state["newLibrary"],
                "story": {"id": None, "title": "IPAD SYNTHETIC TEST"},
                "photos": [{"name": "synthetic.png", "type": "image/png", "data": base64.b64encode(PNG).decode(),
                            "title": "LOCAL TEST", "date": "2026-10-29", "text": "Synthetic fixture only"}]}

    def import_headers(self, state):
        return {"Origin": f"http://127.0.0.1:{self.server.server_port}",
                "Content-Type": "application/json", "X-Undertow-Token": state["token"]}

    def test_authenticated_import_reuses_library_transaction_and_stale_revision_guard(self):
        state = self.library_state()
        request = json.dumps(self.import_payload(state)).encode()
        headers = self.import_headers(state)
        original = (self.root / "dist/photos.json").read_bytes()
        status, _, body = self.request(self.prefix + "/api/photos", "POST", request, headers)
        self.assertEqual(status, 201)
        self.assertEqual(json.loads(body)["count"], 1)
        photos = json.loads((self.root / "dist/photos.json").read_text())["photos"]
        stories = json.loads((self.root / "dist/stories.json").read_text())["stories"]
        self.assertEqual((self.root / "dist" / photos[0]["src"]).read_bytes(), PNG)
        self.assertEqual(stories[0]["chapters"][0]["photo"], photos[0]["id"])
        backups = list((self.root / "work/library-backups").glob("browser-*"))
        self.assertEqual(len(backups), 1)
        self.assertEqual((backups[0] / "photos.json").read_bytes(), original)
        self.assertEqual(self.library_state()["photoCount"], 1)
        self.assertEqual(self.request(self.prefix + "/api/photos", "POST", request, headers)[0], 409)
        self.assertEqual(len(json.loads((self.root / "dist/photos.json").read_text())["photos"]), 1)

    def test_import_requires_private_link_same_host_same_origin_and_csrf_token(self):
        state = self.library_state()
        body = json.dumps(self.import_payload(state)).encode()
        original = (self.root / "dist/photos.json").read_bytes()
        for changes in ({"Origin": "http://other.example"}, {"Host": "other.example"}, {"X-Undertow-Token": "wrong"}, {"X-Undertow-Token": ""}, {"Sec-Fetch-Site": "cross-site"}, {"Origin": ""}):
            with self.subTest(changes=changes):
                headers = self.import_headers(state)
                headers.update(changes)
                self.assertEqual(self.request(self.prefix + "/api/photos", "POST", body, headers)[0], 403)
        for path in ("/api/photos", "/wrong-key/api/photos"):
            self.assertEqual(self.request(path, "POST", body, self.import_headers(state))[0], 404)
        for headers in ({"Host": "other.example"}, {"Origin": "http://other.example"}, {"Sec-Fetch-Site": "cross-site"}):
            self.assertEqual(self.request(self.prefix + "/api/library", headers=headers)[0], 403)
        self.assertEqual((self.root / "dist/photos.json").read_bytes(), original)

    def test_import_validation_and_body_limit_leave_fixture_catalog_unchanged(self):
        state = self.library_state()
        payload = self.import_payload(state)
        payload["photos"][0]["data"] = base64.b64encode(b"not a photo").decode()
        original = (self.root / "dist/photos.json").read_bytes()
        self.assertEqual(self.request(self.prefix + "/api/photos", "POST", json.dumps(payload).encode(), self.import_headers(state))[0], 400)
        headers = self.import_headers(state)
        headers["Content-Type"] = "text/plain"
        self.assertEqual(self.request(self.prefix + "/api/photos", "POST", b"{}", headers)[0], 415)
        headers = self.import_headers(state)
        headers["Content-Length"] = str(33 * 1024 * 1024)
        self.assertEqual(self.request(self.prefix + "/api/photos", "POST", None, headers)[0], 413)
        self.assertEqual((self.root / "dist/photos.json").read_bytes(), original)

    def test_head_library_has_no_response_body(self):
        status, headers, body = self.request(self.prefix + "/api/library", "HEAD")
        self.assertEqual(status, 200)
        self.assertTrue(headers["Content-Type"].startswith("application/json"))
        self.assertEqual(body, b"")

    def test_key_is_persisted_and_invalid_existing_key_is_not_replaced(self):
        key = SHARE.get_access_key(self.root)
        self.assertEqual(key, self.server.access_key)
        self.assertEqual(SHARE.get_access_key(self.root), key)
        key_path = self.root / "work" / "ipad-access-key"
        key_path.write_text("invalid", encoding="ascii")
        with self.assertRaises(ValueError):
            SHARE.get_access_key(self.root)
        self.assertEqual(key_path.read_text(), "invalid")

    def test_bind_host_requires_explicit_private_ipv4(self):
        for host in ("192.168.43.174", "10.0.0.4", "172.16.0.3", "127.0.0.1"):
            self.assertEqual(SHARE.validate_host(host), host)
        for host in ("0.0.0.0", "8.8.8.8", "::", "::1", "localhost", "255.255.255.255"):
            with self.subTest(host=host), self.assertRaises(ValueError):
                SHARE.validate_host(host)


class ShareSupervisorTests(unittest.TestCase):
    def test_share_branch_uses_selected_host_and_recovers_its_server(self):
        # A synthetic share.py provides private fixture shutdown routes; the real
        # album server deliberately has no remote shutdown API.
        with tempfile.TemporaryDirectory(prefix="undertow-share-watch-test-") as directory:
            root = Path(directory)
            marker = SHARE.secrets.token_urlsafe(24)
            (root / "share.py").write_text('''
import argparse, http.server, json, os, threading
parser=argparse.ArgumentParser()
parser.add_argument('port',type=int)
parser.add_argument('--host',required=True)
args=parser.parse_args()
class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self,*args): pass
    def do_GET(self):
        body=json.dumps({'host':args.host,'pid':os.getpid(),'marker':MARKER}).encode()
        self.send_response(200); self.send_header('Content-Length',str(len(body))); self.end_headers()
        self.wfile.write(body); self.wfile.flush()
        if self.path=='/'+MARKER+'/crash': os._exit(19)
        if self.path=='/'+MARKER+'/stop': threading.Thread(target=server.shutdown,daemon=True).start()
server=http.server.ThreadingHTTPServer((args.host,args.port),Handler)
server.serve_forever(poll_interval=0.05)
server.server_close()
'''.replace("MARKER", repr(marker)), encoding="utf-8")
            with socket.socket() as probe:
                probe.bind(("127.0.0.1", 0))
                port = probe.getsockname()[1]
            bootstrap = "from pathlib import Path; import runpy,sys; runpy.run_path(sys.argv[1])['supervise'](Path(sys.argv[2]),int(sys.argv[3]),share_host='127.0.0.1')"
            guard = subprocess.Popen([sys.executable, "-c", bootstrap, str(PROJECT / "scripts" / "preview-service.py"), str(root), str(port)], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))

            def request(path="/"):
                connection = http.client.HTTPConnection("127.0.0.1", port, timeout=0.5)
                try:
                    connection.request("GET", path)
                    response = connection.getresponse()
                    return json.loads(response.read())
                finally:
                    connection.close()

            def ready(excluding=None):
                deadline = time.monotonic() + 10
                while time.monotonic() < deadline:
                    try:
                        state = request()
                        if state["marker"] == marker and state["pid"] != excluding:
                            return state
                    except (OSError, ValueError, http.client.HTTPException):
                        pass
                    time.sleep(0.05)
                self.fail("The synthetic LAN supervisor did not become ready.")

            try:
                first = ready()
                self.assertEqual(first["host"], "127.0.0.1")
                request("/" + marker + "/crash")
                recovered = ready(first["pid"])
                self.assertNotEqual(recovered["pid"], first["pid"])
                log = (root / "work" / f"preview-{port}.guard.log").read_text()
                self.assertIn("Server exited (19); restarting.", log)
            finally:
                guard.terminate()
                guard.wait(timeout=5)
                try:
                    request("/" + marker + "/stop")
                except (OSError, ValueError, http.client.HTTPException):
                    pass
                deadline = time.monotonic() + 5
                while time.monotonic() < deadline:
                    try:
                        with socket.create_connection(("127.0.0.1", port), timeout=0.1):
                            time.sleep(0.05)
                    except OSError:
                        break


if __name__ == "__main__":
    unittest.main()
