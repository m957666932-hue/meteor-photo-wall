"""Keep an album server alive in the current Windows user session.

The default supervises loopback serve.py; --share-host opts into the protected LAN album.
"""
import argparse
import contextlib
import os
from pathlib import Path
import socket
import subprocess
import sys
import time


@contextlib.contextmanager
def service_lock(path):
    """An OS-owned lock is released even if this process is terminated."""
    stream = path.open("a+b")
    if path.stat().st_size == 0:
        stream.write(b"0")
        stream.flush()
    stream.seek(0)
    try:
        if os.name == "nt":
            import msvcrt
            msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        stream.close()
        yield False
        return
    try:
        yield True
    finally:
        stream.close()


def port_busy(port, host="127.0.0.1"):
    try:
        with socket.create_connection((host, port), timeout=1):
            return True
    except OSError:
        return False


def supervise(project, port, demo=False, share_host=None):
    work = project / "work"
    work.mkdir(exist_ok=True)
    with service_lock(work / f"preview-{port}.lock") as acquired:
        if not acquired:
            return
        (work / f"preview-{port}.guard.pid").write_text(str(os.getpid()), encoding="ascii")
        with (work / f"preview-{port}.guard.log").open("a", encoding="utf-8", buffering=1) as log:
            def record(message):
                print(time.strftime("%Y-%m-%d %H:%M:%S"), message, file=log, flush=True)

            record("Supervisor started; protected LAN album." if share_host else "Supervisor started; serving localhost only.")
            delay = 0.5
            while True:
                # Adopt an existing server without killing it or occupying another port.
                # If it goes away, the next iteration starts this project's server.
                if port_busy(port, share_host or "127.0.0.1"):
                    time.sleep(2)
                    continue
                args = [sys.executable, str(project / ("share.py" if share_host else "serve.py")), str(port)]
                if share_host:
                    args.extend(["--host", share_host])
                elif demo:
                    args.append("--demo")
                started = time.monotonic()
                try:
                    with (work / f"preview-{port}.out.log").open("ab") as out, \
                            (work / f"preview-{port}.err.log").open("ab") as err:
                        child = subprocess.Popen(
                            args, cwd=project, stdin=subprocess.DEVNULL, stdout=out, stderr=err,
                            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                        )
                        (work / f"preview-{port}.pid").write_text(str(child.pid), encoding="ascii")
                        record(f"Server started (PID {child.pid}).")
                        code = child.wait()
                    record(f"Server exited ({code}); restarting.")
                except OSError as error:
                    record(f"Unable to start server: {type(error).__name__}; retrying.")
                if time.monotonic() - started > 30:
                    delay = 0.5
                time.sleep(delay)
                delay = min(30, delay * 2)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("port", nargs="?", type=int, default=8766)
    parser.add_argument("--demo", action="store_true")
    parser.add_argument("--share-host", help="Opt into the read-only LAN viewer on this IPv4 address")
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error("port must be between 1 and 65535")
    supervise(Path(__file__).resolve().parents[1], args.port, args.demo, args.share_host)
