"""Real supervisor lifecycle checks using an isolated, synthetic HTTP server."""
import http.client
import json
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import uuid


PROJECT = Path(__file__).resolve().parents[1]
SUPERVISOR = PROJECT / "scripts" / "preview-service.py"
BOOTSTRAP = """
from pathlib import Path
import runpy, sys
runpy.run_path(sys.argv[1])['supervise'](Path(sys.argv[2]), int(sys.argv[3]))
"""
SYNTHETIC_SERVER = '''
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json, os, sys, threading
from pathlib import Path
root = Path(__file__).resolve().parent
token = (root / 'fixture-token').read_text()
marker = sys.argv[2] if len(sys.argv) > 2 else 'native-fixture'
class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args): pass
    def do_GET(self):
        data = json.dumps({'pid': os.getpid(), 'marker': marker}).encode()
        self.send_response(200)
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)
        self.wfile.flush()
        if self.path == '/crash/' + token:
            os._exit(17)
        if self.path == '/exit/' + token:
            threading.Thread(target=server.shutdown, daemon=True).start()
server = ThreadingHTTPServer(('127.0.0.1', int(sys.argv[1])), Handler)
server.serve_forever(poll_interval=0.05)
server.server_close()
'''


class PreviewServiceTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(tempfile.mkdtemp(prefix="undertow-service-test-"))
        (self.root / "serve.py").write_text(SYNTHETIC_SERVER, encoding="utf-8")
        self.token = uuid.uuid4().hex
        (self.root / "fixture-token").write_text(self.token, encoding="ascii")
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 0))
            self.port = probe.getsockname()[1]
        self.processes = []

    def start_guard(self):
        process = subprocess.Popen(
            [sys.executable, "-c", BOOTSTRAP, str(SUPERVISOR), str(self.root), str(self.port)],
            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        self.processes.append(process)
        return process

    def request(self, path="/"):
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=0.6)
        try:
            connection.request("GET", path)
            response = connection.getresponse()
            self.assertEqual(response.status, 200)
            return json.loads(response.read())
        finally:
            connection.close()

    def wait_for(self, predicate, timeout=10):
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            try:
                result = predicate()
                if result:
                    return result
            except (OSError, ValueError, http.client.HTTPException):
                pass
            time.sleep(0.05)
        self.fail("Synthetic service did not reach the expected lifecycle state")

    def ready(self, marker="native-fixture", excluding=None):
        def probe():
            state = self.request()
            return state if state["marker"] == marker and state["pid"] != excluding else None
        return self.wait_for(probe)

    def guard_pid(self):
        return int((self.root / "work" / f"preview-{self.port}.guard.pid").read_text())

    def tearDown(self):
        # Stop only process handles created by this test; never a PID from production.
        for process in reversed(self.processes):
            if process.poll() is None:
                process.terminate()
                process.wait(timeout=5)
        # The fixture has an unguessable local shutdown route, so no PID-based kill
        # is needed for its supervised child. Guards have already stopped restarting.
        try:
            self.request("/exit/" + self.token)
        except (OSError, ValueError, http.client.HTTPException):
            pass
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            try:
                with socket.create_connection(("127.0.0.1", self.port), timeout=0.1):
                    time.sleep(0.05)
            except OSError:
                break
        target = self.root.resolve()
        self.assertEqual(target.parent, Path(tempfile.gettempdir()).resolve())
        self.assertTrue(target.name.startswith("undertow-service-test-"))
        shutil.rmtree(target)

    def test_cold_start_duplicate_click_keeps_one_guard_and_server(self):
        guard = self.start_guard()
        first = self.ready()
        self.assertEqual(self.guard_pid(), guard.pid)
        duplicate = self.start_guard()
        self.assertEqual(duplicate.wait(timeout=5), 0)
        self.assertEqual(self.guard_pid(), guard.pid)
        self.assertEqual(self.request()["pid"], first["pid"])

    def test_child_exit_recovers_with_a_new_server_pid(self):
        self.start_guard()
        first = self.ready()
        self.request("/crash/" + self.token)
        recovered = self.ready(excluding=first["pid"])
        self.assertNotEqual(recovered["pid"], first["pid"])
        log = (self.root / "work" / f"preview-{self.port}.guard.log").read_text()
        self.assertIn("Server exited (17); restarting.", log)

    def test_guard_termination_releases_lock_and_next_guard_adopts_child(self):
        guard = self.start_guard()
        first = self.ready()
        guard.terminate()
        guard.wait(timeout=5)
        replacement = self.start_guard()
        self.wait_for(lambda: self.guard_pid() == replacement.pid)
        self.assertEqual(self.request()["pid"], first["pid"])
        self.request("/exit/" + self.token)
        self.ready(excluding=first["pid"])

    def test_foreign_port_is_left_alone_then_recovered_when_free(self):
        foreign = subprocess.Popen(
            [sys.executable, str(self.root / "serve.py"), str(self.port), "foreign-fixture"],
            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        self.processes.append(foreign)
        state = self.ready(marker="foreign-fixture")
        guard = self.start_guard()
        self.wait_for(lambda: self.guard_pid() == guard.pid)
        self.assertEqual(self.request()["pid"], state["pid"])
        self.assertIsNone(foreign.poll())
        self.assertFalse((self.root / "work" / f"preview-{self.port}.pid").exists())
        self.request("/exit/" + self.token)
        foreign.wait(timeout=5)
        self.ready()


if __name__ == "__main__":
    unittest.main()
