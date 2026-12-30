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


def main():
    token = os.environ["CLEANER_TOKEN"]
    if len(token) < 32:
        raise ValueError("Use a random preview token")
    with temporary_database() as uri, TemporaryDirectory() as d:
        service = Cleaner(uri, Disk(d))
        stop = threading.Event()

        def schedule():
            while not stop.wait(0.4):
                tick(service)

        with service.db() as db:
            db.execute(Path(__file__).with_name("001_cleaner.sql").read_text())
        job = seed(service)
        t = threading.Thread(target=schedule)
        t.start()
        # Uvicorn re-raises the captured signal after shutting down. Unwind the
        # database context even when the terminal closes the preview.
        signal.signal(signal.SIGTERM, lambda *_: None)
        try:
            uvicorn.run(
                app_for(service, {digest(token): {"job": job}}, True),
                host="127.0.0.1",
                port=8674,
                access_log=False,
            )
        finally:
            stop.set()
            t.join()
            service.pool.close()


if __name__ == "__main__":
    main()
