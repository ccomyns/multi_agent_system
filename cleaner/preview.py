"""Disposable UI and MCP preview. Never reads cloud configuration."""

import os
import signal
import threading
from pathlib import Path
from tempfile import TemporaryDirectory

import uvicorn

from .api import app_for
from .contracts import digest
from .control import tick
from .demo import seed
from .service import Cleaner
from .storage import Disk
from .testdb import temporary_database


def serve(service, job, token, port, *, inference=None):
    if len(token) < 32:
        raise ValueError("Use a random preview token")
    stop = threading.Event()

    def schedule():
        while not stop.wait(0.4):
            tick(service, inference=inference)

    t = threading.Thread(target=schedule)
    t.start()
    # Uvicorn re-raises the captured signal after shutting down. Unwind the
    # database context even when the terminal closes the preview.
    signal.signal(signal.SIGTERM, lambda *_: None)
    try:
        uvicorn.run(
            app_for(service, {digest(token): {"job": job}}, True),
            host="127.0.0.1",
            port=port,
            access_log=False,
        )
    finally:
        stop.set()
        t.join()


def main():
    with temporary_database() as uri, TemporaryDirectory() as d:
        service = Cleaner(uri, Disk(d))
        try:
            with service.db() as db:
                db.execute(Path(__file__).with_name("001_cleaner.sql").read_text())
            serve(service, seed(service), os.environ["CLEANER_TOKEN"], 8674)
        finally:
            service.pool.close()


if __name__ == "__main__":
    main()
