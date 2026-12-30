"""A private, socket-only cluster. Never use an existing DSN for tests."""

import subprocess
import tempfile
from contextlib import contextmanager
from pathlib import Path


@contextmanager
def temporary_database():
    from pgserver._commands import POSTGRES_BIN_PATH

    with tempfile.TemporaryDirectory(dir="/tmp") as d:

        def run(command, *args):
            subprocess.run(
                [Path(POSTGRES_BIN_PATH) / command, "-D", d, *args],
                check=True,
                stdout=subprocess.DEVNULL,
            )

        run("initdb", "-A", "trust", "-U", "postgres", "--encoding=UTF8", "--locale=C")
        run(
            "pg_ctl",
            "-l",
            d + "/server.log",
            "-o",
            f"-k {d} -c listen_addresses='' -c shared_buffers=12MB",
            "-w",
            "start",
        )
        try:
            yield f"host={d} user=postgres dbname=postgres"
        finally:
            run("pg_ctl", "-m", "fast", "-w", "stop")
