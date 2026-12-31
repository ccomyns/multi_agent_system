import os
import unittest

from cleaner.fixture import run
from cleaner.planning import pack
from cleaner.storage import MIB


class Fixtures(unittest.TestCase):
    def test_deal(self):
        (event,) = run()
        self.assertEqual(
            (
                event["target"],
                event["closed"],
                event["signed"],
                event["ownership"],
                event["cash_paid"],
                event["net_consideration"],
                event["amount"],
                event["review"],
            ),
            (
                "Recipe",
                "2025-04-14",
                "2025-03-01",
                69.64,
                58800000,
                87600000,
                None,
                "accepted",
            ),
        )
        self.assertEqual(len(event["evidence"]), 2)

    def test_outlier(self):
        small = [{"key": str(i), "version": "1", "size": 10 * MIB} for i in range(100)]
        self.assertEqual(len(pack(small, MIB)), 100)
        with self.assertRaisesRegex(ValueError, "Quarantine"):
            pack([{"key": "giant", "version": "2", "size": 1024 * MIB}] + small, MIB)

    def test_conflict(self):
        from cleaner.scripts.validate_acquisitions import reduce_events

        row = run()[0]["sources"][0]
        (conflict,) = reduce_events([row, dict(row, cash_paid=123)])
        self.assertEqual(conflict["review"], "review")
        self.assertIsNone(conflict["cash_paid"])


@unittest.skipUnless(
    os.getenv("CLEANER_TEST_DB") == "1", "Run with disposable PostgreSQL"
)
class Durable(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from pathlib import Path
        from tempfile import TemporaryDirectory

        from cleaner.service import Cleaner
        from cleaner.storage import Disk
        from cleaner.testdb import temporary_database

        uri = cls.enterClassContext(temporary_database())
        cls.c = Cleaner(uri, Disk(cls.enterClassContext(TemporaryDirectory())))
        cls.addClassCleanup(cls.c.pool.close)
        with cls.c.db() as db:
            db.execute(Path("cleaner/001_cleaner.sql").read_text())

    def setUp(self):
        from cleaner.demo import seed

        self.job = seed(self.c)
        self.args = {
            "script": "scripts/parse_sec.py",
            "input": "raw/sec-filings",
            "output": "parsed",
        }

    def schedule(self, key="one"):
        from cleaner.service import LOCAL

        self.eid = self.c.submit(self.job, key, self.args)["execution_id"]
        with self.c.db() as db:
            e = db.execute(
                "select * from processing_executions where id=%s", (self.eid,)
            ).fetchone()
        self.c.schedule(e, LOCAL)
        return self.eid

    def token(self):
        import secrets

        from cleaner.contracts import digest

        t = secrets.token_hex(16)
        with self.c.db() as db:
            db.execute(
                """insert into worker_allocations(id,execution,provider,state,bootstrap,deadline,rate,shape)
    values(%s,%s,'local','ACTIVE',%s,now()+interval '10 minutes',0,'{}')""",
                (secrets.token_hex(10), self.eid, digest(t)),
            )
        session = self.c.register(t)
        with self.assertRaises(ValueError):
            self.c.register(t)
        return session

    def test_workflow_monitor(self):
        from cleaner.control import tick, workflow

        with self.assertRaisesRegex(ValueError, "100-document"):
            workflow(self.c, self.job, "wrong", "raw/sec-filings", sec_test=True)
        run = workflow(self.c, self.job, "first", "raw/sec-filings")
        self.assertEqual(run["documents"], 4)
        self.assertIsNone(run["elapsed_seconds"])
        self.assertFalse(run["stages"])
        for _ in range(8):
            tick(self.c)
        run = workflow(self.c, self.job, "first")
        self.assertTrue(run["done"])
        self.assertEqual(run["allocations_remaining"], 0)
        self.assertEqual(
            [s["kind"] for s in run["stages"]],
            ["parsed", "candidates", "responses", "events"],
        )
        self.assertEqual(run["stages"][0]["completed"], 4)
        self.assertEqual(run["stages"][1]["completed"], 4)
        self.assertIsNone(run["stages"][2]["input_tps"])
        self.assertIsNone(run["stages"][2]["input_tokens"])
        self.assertGreater(run["elapsed_seconds"], 0)
        self.assertEqual(
            workflow(self.c, self.job, "first")["elapsed_seconds"],
            run["elapsed_seconds"],
        )
        workflow(self.c, self.job, "second", "raw/sec-filings")
        tick(self.c)
        other = workflow(self.c, self.job, "second")
        self.assertGreater(other["remaining_seconds"], 0)
        self.assertEqual(len(other["stages"]), 1)
        self.assertNotEqual(other["execution_id"], run["stages"][0]["execution_id"])
        workflow(self.c, self.job, "second", cancel=True)
        tick(self.c)
        self.assertTrue(workflow(self.c, self.job, "second")["done"])

    def test_openrouter_controller_workflow(self):
        import httpx

        from cleaner.control import InferencePool, tick, workflow
        from cleaner.openrouter import MODEL, OpenRouter, cost
        from cleaner.queue import J
        from cleaner.service import LOCAL

        calls = []

        def endpoint(request):
            calls.append(request)
            return httpx.Response(
                200,
                json={
                    "model": MODEL,
                    "service_tier": "flex",
                    "choices": [
                        {
                            "message": {"content": '{"events":[]}'},
                            "finish_reason": "stop",
                        }
                    ],
                    "usage": {"prompt_tokens": 200, "completion_tokens": 10},
                },
            )

        pool = InferencePool(
            OpenRouter("test-key", transport=httpx.MockTransport(endpoint))
        )
        self.addCleanup(pool.close)
        with self.c.db() as db:
            db.execute(
                "update cleaning_jobs set policy=%s where id=%s",
                (J(dict(LOCAL, external_inference=True, paid=True)), self.job),
            )
            db.execute(
                "update dataset_revisions set public_sec=true where job=%s", (self.job,)
            )
        workflow(self.c, self.job, "router", "raw/sec-filings")
        for _ in range(14):
            tick(self.c, inference=pool)
            for future in pool.pending:
                future.result(timeout=10)
            run = workflow(self.c, self.job, "router")
            if run["done"]:
                break
        self.assertEqual(run["state"], "SUCCEEDED", run.get("error"))
        api = run["stages"][2]
        self.assertTrue(calls)
        self.assertEqual(api["model"], MODEL)
        self.assertEqual(api["compute"], "api")
        self.assertEqual(api["tier"], "flex")
        self.assertEqual(api["requests"], len(calls))
        self.assertEqual(api["planned_requests"], len(calls))
        self.assertNotIn("test-key", str(run))
        self.assertEqual(run["allocations_remaining"], 0)
        info = self.c.status(self.job, api["execution_id"])
        self.assertAlmostEqual(info["spent_usd"], cost(200, 10) * len(calls))
        self.assertGreater(info["plan"]["reserve_usd"], info["spent_usd"])
        args = {
            "script": "scripts/extract_acquisitions.py",
            "input": "runs/router/candidates",
            "output": "new",
            "constraints": {"max_cost_usd": 1e-9},
        }
        self.assertFalse(self.c.submit(self.job, "estimate", args, dry=True)["allowed"])
        with self.c.db() as db:
            db.execute(
                "update dataset_revisions set public_sec=false where job=%s",
                (self.job,),
            )
        with self.assertRaisesRegex(ValueError, "External inference disabled"):
            self.c.submit(self.job, "private", args)

    def test_inference_telemetry(self):
        from fastapi.testclient import TestClient

        from cleaner.api import app_for
        from cleaner.contracts import digest
        from cleaner.control import advance, tick, workflow
        from cleaner.service import LOCAL
        from cleaner.telemetry import stages
        from cleaner.worker import perform

        workflow(self.c, self.job, "metrics", "raw/sec-filings")
        for _ in range(4):
            tick(self.c)
        advance(self.c)
        self.eid = workflow(self.c, self.job, "metrics")["execution_id"]
        with self.c.db() as db:
            e = db.execute(
                "select * from processing_executions where id=%s", (self.eid,)
            ).fetchone()
        self.c.schedule(e, LOCAL)
        # Exercise the live usage path without starting a paid provider.
        with self.c.db() as db:
            db.execute(
                """update processing_executions set spec=jsonb_set(
                spec,'{profile,revision}',to_jsonb('test-model'::text)) where id=%s""",
                (self.eid,),
            )
            self.assertEqual(stages(db, self.job + 1, [self.eid]), [])
        session = self.token()
        task = self.c.claim(session)
        lease = (session, task["n"], task["generation"])
        items, key, _ = self.c.objects(*lease)
        client = TestClient(app_for(self.c, {}))

        def report(usage, generation=task["generation"]):
            return client.post(
                "/workers/usage",
                headers={"Authorization": "Bearer " + session},
                json={"n": task["n"], "generation": generation, "usage": usage},
            ).status_code

        def read():
            with self.c.db() as db:
                return stages(db, self.job, [self.eid])[0]

        self.assertEqual(read()["compute"], "api")
        self.assertGreater(read()["prompt_tokens"], 0)
        self.assertIsNone(read()["input_tps"])
        counts = {
            "requests": 1,
            "input_tokens": 100,
            "output_tokens": 20,
            "seconds": 2.0,
        }
        self.assertEqual(report(counts, generation=0), 409)
        self.assertEqual(report(counts), 200)
        self.assertEqual(report(dict(counts, output_tokens=0)), 200)
        self.assertEqual(read()["input_tps"], 50)
        self.assertEqual(read()["output_tps"], 10)
        self.assertEqual(report(dict(counts, seconds=-1)), 409)
        reports = []
        data = perform(
            task,
            items,
            self.c.store.get,
            infer=lambda req: ({"events": []}, [120, 30], "stop"),
            report=reports.append,
        )
        self.assertEqual(reports[0]["input_tokens"], 120)
        self.c.store.put(key, data)
        receipt = self.c.complete(*lease, digest(data))
        self.assertEqual(report(counts), 409)
        actual = read()
        self.assertEqual(actual["input_tokens"], receipt["covered"] * 120)
        self.assertEqual(actual["output_tokens"], receipt["covered"] * 30)
        self.assertAlmostEqual(actual["input_tps"] / actual["output_tps"], 4)
        self.assertEqual(actual["processing"], 0)
        self.assertEqual(actual["completed"], actual["total"])
        self.c.cancel(self.job, self.eid)

    def test_replay(self):
        self.schedule()
        self.assertEqual(
            self.c.submit(self.job, "one", self.args)["execution_id"], self.eid
        )
        with self.assertRaises(ValueError):
            self.c.submit(self.job, "one", dict(self.args, output="other"))
        with self.assertRaises(ValueError):
            self.c.status(self.job + 1, self.eid)
        with self.assertRaises(ValueError):
            self.c.submit(self.job, "bad", dict(self.args, output="../bad"))
        with self.c.db() as db:
            self.assertEqual(
                len(
                    db.execute(
                        "select * from outbox where execution=%s", (self.eid,)
                    ).fetchall()
                ),
                1,
            )

    def test_concurrent(self):
        from concurrent.futures import ThreadPoolExecutor

        from psycopg.types.json import Jsonb

        from cleaner.contracts import digest, encode
        from cleaner.fixture import documents
        from cleaner.worker import perform

        # Force one tiny real file per shard to exercise the claim and commit paths.
        self.schedule()
        doc, data = next(documents())
        with self.c.db() as db:
            db.execute("delete from processing_shards where execution=%s", (self.eid,))
            for i in range(100):
                ref = self.c.store.put("raw/test-" + str(i), data)
                m = self.c.store.put(
                    f"test/{self.eid}/{i}",
                    encode([dict(doc) | ref | {"document_id": str(i)}]),
                )
                db.execute(
                    "insert into processing_shards(execution,n,units,weight,manifest) values(%s,%s,1,1,%s)",
                    (self.eid, i, Jsonb(m)),
                )

        def drain(token):
            done = []
            while True:
                task = self.c.claim(token)
                if task["action"] != "WORK":
                    return done
                lease = (token, task["n"], task["generation"])
                items, key, _ = self.c.objects(*lease)
                output = perform(task, items, self.c.store.get)
                self.c.store.put(key, output)
                self.c.complete(*lease, digest(output))
                done.append(task["n"])

        with ThreadPoolExecutor(32) as pool:
            result = list(pool.map(drain, [self.token() for _ in range(32)]))
        self.assertEqual(sorted(i for batch in result for i in batch), list(range(100)))

    def test_stale(self):
        from cleaner.contracts import digest
        from cleaner.worker import perform

        self.schedule()
        first, second = self.token(), self.token()
        t = self.c.claim(first)
        self.assertEqual(self.c.claim(second)["action"], "WAIT")
        lease = (first, 0, 1)
        items, key, _ = self.c.objects(*lease)
        data = perform(t, items, self.c.store.get)
        self.c.store.put(key, data)
        with self.c.db() as db:
            db.execute(
                "update processing_shards set expiry=now() where execution=%s",
                (self.eid,),
            )
        self.c.reap()
        with self.c.db() as db:
            db.execute(
                "update processing_shards set retry=now() where execution=%s",
                (self.eid,),
            )
        self.assertEqual(self.c.claim(second)["generation"], 2)
        other = (second, 0, 2)
        _, key2, _ = self.c.objects(*other)
        self.c.store.put(key2, data)
        receipt = self.c.complete(*other, digest(data))
        self.assertEqual(self.c.complete(*other, digest(data)), receipt)
        with self.assertRaises(ValueError):
            self.c.complete(*lease, digest(data))
        with self.assertRaises(ValueError):
            self.c.lease(*lease, "heartbeat")
        with self.assertRaises(ValueError):
            self.c.store.put(key2, b"corrupt")

    def test_cancel(self):
        self.schedule()
        t = self.token()
        self.c.claim(t)
        for _ in range(2):
            self.c.cancel(self.job, self.eid)
        self.assertEqual(self.c.claim(t)["action"], "STOP")
        with self.assertRaises(ValueError):
            self.c.lease(t, 0, 1, "heartbeat")
        self.c.reap()
        self.assertEqual(self.c.status(self.job, self.eid)["state"], "CANCELLED")

    def test_empty(self):
        from cleaner.control import tick, workflow

        self.c.register_source(self.job, "raw/empty", [])
        workflow(self.c, self.job, "empty", "raw/empty")
        for _ in range(8):
            tick(self.c)
        result = workflow(self.c, self.job, "empty")
        self.assertEqual(result["state"], "SUCCEEDED")
        self.assertEqual(result["quality"]["rows"], 0)
        with self.c.db() as db:
            self.assertFalse(
                db.execute(
                    "select * from worker_allocations where execution in (select id from processing_executions where job=%s)",
                    (self.job,),
                ).fetchall()
            )

    def test_tools_and_lineage(self):
        import secrets
        from unittest.mock import patch

        from fastapi.testclient import TestClient

        from cleaner import mcp_server as mcp
        from cleaner.api import app_for
        from cleaner.contracts import digest
        from cleaner.control import tick

        token = secrets.token_urlsafe(32)
        api = TestClient(app_for(self.c, {digest(token): {"job": self.job}}, True))
        self.assertEqual(
            api.post(
                "/tools/sources",
                json={},
                headers={"Authorization": "Bearer " + "x" * 32},
            ).status_code,
            403,
        )

        def call(action, **body):
            r = api.post(
                "/tools/" + action,
                json=body,
                headers={"Authorization": "Bearer " + token},
            )
            self.assertEqual(r.status_code, 200, r.text)
            return r.json()

        with (
            patch.object(mcp, "call", call),
            patch.dict(
                os.environ, CLEANER_INVOCATIONS=str(self.c.store.root / "invocations")
            ),
        ):
            self.assertEqual(mcp.estimate_job_cost(**self.args)["estimate_usd"], 0)
            ids = []
            for script, src, dest in [
                ("parse_sec", "raw/sec-filings", "parsed"),
                ("find_acquisition_passages", "parsed", "candidates"),
                ("extract_acquisitions", "candidates", "responses"),
                ("validate_acquisitions", "responses", "validated"),
                ("validate_acquisitions", "responses", "validated"),
            ]:
                args = {
                    "script": "scripts/" + script + ".py",
                    "input": src,
                    "output": dest,
                }
                if dest == "responses":
                    res = mcp.submit_inference_job(**args)
                else:
                    res = mcp.submit_cpu_job(**args)
                ids.append(res["execution_id"])
                for _ in range(2):
                    tick(self.c)
                self.assertEqual(mcp.get_job_status(ids[-1])["state"], "SUCCEEDED")
            (item,) = mcp.inspect_dataset("validated")["sample"]
            self.assertEqual(item["target"], "Recipe")
            self.assertEqual(len(call("events")), 5)
            call("ack", execution_id=ids[0])
            self.assertEqual(len(call("events")), 4)
            status = mcp.cancel_job(mcp.submit_cpu_job(**self.args)["execution_id"])
            self.assertEqual(status["state"], "CANCEL_REQUESTED")
            with self.assertRaises(ValueError):
                self.c.promote_shared(self.job, 1, "cleaned/test")

    def test_ambiguous_launch(self):
        from unittest.mock import Mock

        from cleaner.control import tick
        from cleaner.providers import Cloud

        self.schedule()
        with self.c.db() as db:
            db.execute(
                "update worker_allocations set provider='batch' where execution=%s",
                (self.eid,),
            )
        batch = Mock()
        batch.launch.side_effect = TimeoutError()
        batch.find.return_value = "provider-id"
        cloud = Cloud({"batch": batch}, "https://test.invalid", True)
        with self.assertLogs(level="ERROR"):
            cloud.reconcile(self.c)
        cloud.reconcile(self.c)
        self.assertEqual(batch.launch.call_count, 1)
        self.c.cancel(self.job, self.eid)
        batch.stop.return_value = False
        with self.assertLogs(level="ERROR"):
            tick(self.c, cloud, True)
        self.assertEqual(self.c.status(self.job, self.eid)["allocations_remaining"], 1)
        batch.stop.return_value = True
        tick(self.c, cloud, True)
        self.assertEqual(self.c.status(self.job, self.eid)["allocations_remaining"], 0)
        batch.stop.assert_called_with("provider-id")

    def test_publication_race(self):
        from cleaner.control import tick

        a = self.schedule("first")
        b = self.schedule("second")
        tick(self.c)
        tick(self.c)
        results = [self.c.status(self.job, x) for x in (a, b)]
        self.assertEqual([r["state"] for r in results], ["SUCCEEDED", "FAILED"])
        self.assertEqual(
            self.c.inspect(self.job, "parsed")["revision"], results[0]["revision"]
        )

    def test_budget(self):
        from concurrent.futures import ThreadPoolExecutor

        from cleaner.service import LOCAL

        ids = [
            self.c.submit(self.job, key, self.args)["execution_id"]
            for key in ("a", "b")
        ]

        def attempt(eid):
            with self.c.db() as db:
                row = db.execute(
                    "select * from processing_executions where id=%s", (eid,)
                ).fetchone()
            try:
                self.c.schedule(row, dict(LOCAL, cpu_rate=1, budget=0.75))
            except ValueError:
                return False
            return True

        with ThreadPoolExecutor(2) as pool:
            self.assertEqual(sum(pool.map(attempt, ids)), 1)

    def test_mutable_input(self):
        from cleaner.control import tick
        from cleaner.fixture import documents

        doc, data = next(documents())
        doc.update(self.c.store.put("raw/mutable", data))
        self.c.register_source(self.job, "raw/mutable", [doc])
        (self.c.store.root / doc["key"]).write_bytes(b"changed")
        self.args["input"] = "raw/mutable"
        self.schedule()
        with self.assertLogs(level="ERROR"):
            tick(self.c)
        self.assertEqual(self.c.status(self.job, self.eid)["state"], "FAILED")
        with self.assertRaises(ValueError):
            self.c.inspect(self.job, "parsed")

    def test_profile_parallel(self):
        from cleaner.control import tick
        from cleaner.fixture import documents
        from cleaner.storage import read_rows

        sample, data = next(documents())
        files = []
        for i in range(34):
            ref = self.c.store.put(f"raw/copy{i}", data)
            files.append(sample | ref | {"document_id": str(i)})
        self.c.register_source(self.job, "raw/many", files)
        results = []
        for mode in ("speed", "cost"):
            args = self.args | {
                "input": "raw/many",
                "output": mode,
                "constraints": {"optimization": mode},
            }
            eid = self.c.submit(self.job, mode, args)["execution_id"]
            for _ in range(3):
                tick(self.c)
            result = self.c.status(self.job, eid)
            self.assertEqual(result["state"], "SUCCEEDED")
            self.assertEqual(result["quality"]["covered"], 34)
            self.assertEqual(result["plan"]["workers"], 3 if mode == "speed" else 1)
            if mode == "speed":
                self.assertEqual(result["plan"]["confidence"], "profiled")
            with self.c.db() as db:
                manifest = db.execute(
                    "select manifest from dataset_revisions where id=%s",
                    (result["revision"],),
                ).fetchone()["manifest"]
            results.append(
                [
                    row
                    for ref in self.c.load(manifest)["files"]
                    for row in read_rows(self.c.store.get(ref))
                ]
            )
        self.assertEqual(*results)

    def test_no_hit_skips_inference(self):
        from cleaner.control import tick, workflow
        from cleaner.fixture import documents

        doc, data = next((d, b) for d, b in documents() if d["document_id"] == "no-hit")
        doc.update(self.c.store.put("raw/negative-only", data))
        self.c.register_source(self.job, "raw/no-hits", [doc])
        workflow(self.c, self.job, "no-hits", "raw/no-hits")
        for _ in range(8):
            tick(self.c)
        self.assertEqual(workflow(self.c, self.job, "no-hits")["quality"]["rows"], 0)
        with self.c.db() as db:
            self.assertFalse(
                db.execute(
                    "select * from worker_allocations where execution in (select id from processing_executions where job=%s and spec->>'kind'='responses')",
                    (self.job,),
                ).fetchall()
            )


class Providers(unittest.TestCase):
    def test_agent_wakes_and_resumes(self):
        from pathlib import Path
        from tempfile import TemporaryDirectory
        from unittest.mock import Mock

        from cleaner.agent import conversation

        client = Mock()
        client.request.side_effect = lambda method, args: (
            {"turn": {"id": "t"}}
            if method == "turn/start"
            else {"thread": {"id": "thread"}}
        )
        client.event.return_value = {
            "method": "turn/completed",
            "params": {"turn": {"id": "t", "status": "completed"}},
        }
        mailbox = []

        def request(action, **args):
            if action == "context":
                return {"job": 1, "active": []}
            if action == "events":
                return mailbox
            if action == "ack":
                mailbox.clear()

        with TemporaryDirectory() as d:
            conversation(client, Path(d), "task", request)
            mailbox.append({"payload": {"execution_id": 123, "state": "SUCCEEDED"}})
            conversation(client, Path(d), "task", request)
            self.assertEqual(mailbox, [])
            self.assertIn(
                "thread/resume", [c.args[0] for c in client.request.call_args_list]
            )
            self.assertEqual(client.event.call_count, 2)

    def test_aggregate_unsupported(self):
        from cleaner.contracts import Finding
        from cleaner.scripts.validate_acquisitions import evidence_issues

        data = run()[0]["sources"][0]
        f = Finding.model_validate(
            {k: data[k] for k in Finding.model_fields if k != "evidence"}
            | {"evidence": ["b1"], "amount": 105500000, "amount_basis": "headline"}
        )
        issues = evidence_issues(
            f, {"text": "[b1] Bruker Recipe USD millions\nAll acquisitions | $105.5"}
        )
        self.assertIn("unsupported amount", issues)

    def test_signed_objects(self):
        from urllib.parse import parse_qs, urlparse

        import boto3
        from botocore.config import Config

        from cleaner.storage import S3

        s3 = S3(
            boto3.client(
                "s3",
                region_name="us-east-1",
                aws_access_key_id="test",
                aws_secret_access_key="test",
                config=Config(signature_version="s3v4"),
            ),
            "fixture-bucket",
            "tenant",
        )
        links = s3.authorize(
            [{"key": "raw/test", "version": "v1"}], "jobs/3/attempts/1"
        )
        download = urlparse(links["inputs"][0]["url"])
        self.assertTrue(download.path.endswith("/tenant/raw/test"))
        self.assertEqual(parse_qs(download.query)["versionId"], ["v1"])
        upload = urlparse(links["upload"])
        self.assertTrue(upload.path.endswith("/tenant/jobs/3/attempts/1"))
        self.assertIn("if-none-match", parse_qs(upload.query)["X-Amz-SignedHeaders"][0])

    def test_invocation_persisted(self):
        from tempfile import TemporaryDirectory
        from unittest.mock import patch

        from cleaner import mcp_server as mcp

        keys = []

        def fake(action, **args):
            keys.append(args["invocation"])
            if len(keys) == 1:
                raise TimeoutError
            return {}

        with (
            TemporaryDirectory() as d,
            patch.dict(os.environ, CLEANER_INVOCATIONS=d),
            patch.object(mcp, "call", fake),
        ):
            with self.assertRaises(TimeoutError):
                mcp.submit_cpu_job("scripts/parse_sec.py", "raw/data", "output")
            for _ in range(2):
                mcp.submit_cpu_job("scripts/parse_sec.py", "raw/data", "output")
        self.assertEqual(keys[0], keys[1])
        self.assertNotEqual(keys[1], keys[2])

    def test_stdio_tool_list(self):
        import asyncio
        import sys

        from mcp import ClientSession, StdioServerParameters
        from mcp.client.stdio import stdio_client

        async def check():
            config = StdioServerParameters(
                command=sys.executable, args=["-m", "cleaner.mcp_server"]
            )
            async with (
                stdio_client(config) as (reader, writer),
                ClientSession(reader, writer) as client,
            ):
                await client.initialize()
                tools = (await client.list_tools()).tools
                return {t.name: t.inputSchema for t in tools}

        schemas = asyncio.run(check())
        self.assertEqual(
            set(schemas),
            {
                "submit_cpu_job",
                "submit_inference_job",
                "inspect_dataset",
                "estimate_job_cost",
                "cancel_job",
                "get_job_status",
                "publish_dataset",
            },
        )
        for name in ("submit_inference_job", "estimate_job_cost"):
            self.assertNotIn("model", schemas[name]["properties"])
        self.assertEqual(
            set(schemas["submit_inference_job"]["required"]),
            {"script", "input", "output"},
        )
        self.assertEqual(
            set(schemas["submit_cpu_job"]["required"]), {"script", "input", "output"}
        )
