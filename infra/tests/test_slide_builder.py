import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

# Other runtime tests install a module-level boto3 stub without DynamoDB types.
with patch.dict(sys.modules):
    if "boto3" in sys.modules and not hasattr(sys.modules["boto3"], "__path__"):
        del sys.modules["boto3"]
    from infra.runtime.orch_slide_builder import runner


class SlideBuilderTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        home = Path(tmp.name).resolve()
        self.work = home / "work"
        self.work.mkdir()
        patches = [
            patch.multiple(runner, HOME=home, WORK=self.work),
            patch.dict(os.environ, JOB_ID="12345678-1234-1234-1234-123456789abc", INSTANCE_ID="i-test",
                       JOBS_TABLE="jobs", DECK_TABLE="decks", DECK_BUCKET="private",
                       TIME_LIMIT="30", RUNTIME_HASH="abc"),
            patch.object(runner.boto3, "client"),
        ]
        for p in patches:
            p.start()
            self.addCleanup(p.stop)
        self.run_job = runner.Run()
        self.run_job.s3 = MagicMock()
        self.run_job.db = MagicMock()

    def test_modes_only_attach_reference_images_in_engineering(self):
        root = self.work
        (root / "instructions.md").write_text("general")
        (root / "engineering.md").write_text("drawing")
        with patch.object(runner, "ROOT", root):
            self.assertEqual(runner.guidance(False), ("general", []))
            with self.assertRaises(ValueError):
                runner.guidance(True)
            for index in range(2):
                (root / f"reference-{index}.png").touch()
            text, images = runner.guidance(True)
            self.assertIn("drawing", text)
            self.assertEqual(len(images), 2)

    def test_reject_symlinks_and_oversized_outputs(self):
        file = self.work / "deck.json"
        file.write_text("test")
        with self.assertRaises(ValueError):
            runner.read(file, 2)
        link = self.work / "link"
        link.symlink_to(file)
        with self.assertRaises(ValueError):
            runner.read(link)

    def test_publication_checks_before_atomic_completion(self):
        run = self.run_job
        job = {"design": {}, "original_task": "Demo", "mode": "Engineering"}
        (self.work / "deck.json").write_text(json.dumps({"title": "Test", "slides": [
            {"type": "title"}, {"type": "content", "asset": "graph.png"}]}))
        previews = self.work / "previews"
        (previews / "assets").mkdir(parents=True)
        for f in ["1.png", "2.png", "assets/graph.png"]:
            (previews/f).write_bytes(b"PNG")
        run.s3.head_object.return_value = {"ContentLength": 0}
        with self.assertRaises(ValueError):
            run.publish(job)
        run.db.transact_write_items.assert_not_called()
        stored = {}
        run.s3.put_object.side_effect = lambda **kw: stored.update({kw["Key"]: kw["Body"]})
        run.s3.head_object.side_effect = lambda **kw: {"ContentLength": len(stored[kw["Key"]])}
        run.publish(job)
        actions = run.db.transact_write_items.call_args.kwargs["TransactItems"]
        self.assertIn("orchestrator_instance_id", actions[0]["Update"]["ConditionExpression"])
        self.assertEqual(actions[1]["Delete"]["Key"], runner.attrs(pk="ACTIVE_JOB"))
        card = actions[2]["Put"]["Item"]
        deck = json.loads(stored[card["deckKey"]["S"]])
        self.assertEqual(deck["mode"], "Engineering")
        self.assertEqual(stored[card["assetPrefix"]["S"]+"assets/graph.png"], b"PNG")

    def test_progress_tracks_only_changed_saved_drafts(self):
        run = self.run_job
        run.put = MagicMock()
        path = self.work / "deck.json"
        path.write_text('{"slides":')
        run.checkpoint()
        run.db.update_item.assert_not_called()
        path.write_text('{"slides":[{}]}')
        run.checkpoint()
        run.checkpoint()
        run.put.assert_called_once()
        run.db.update_item.assert_called_once()
        update = run.db.update_item.call_args.kwargs
        self.assertIn("list_append", update["UpdateExpression"])
        self.assertEqual(update["ExpressionAttributeValues"][":event"],
                         {"L": [{"S": "Saved a draft with 1 slide."}]})
        path.write_text('{"slides":[{},{}]}')
        run.checkpoint()
        self.assertEqual(run.db.update_item.call_count, 2)
        self.assertEqual(run.db.update_item.call_args.kwargs["ExpressionAttributeValues"][":phase"],
                         {"S": "Saved a draft with 2 slides."})

    def test_failure_releases_only_owned_lock(self):
        self.run_job.finish()
        update, delete = self.run_job.db.transact_write_items.call_args.kwargs["TransactItems"]
        self.assertEqual(update["Update"]["ExpressionAttributeValues"][":end"]["S"], "failed")
        self.assertEqual(delete["Delete"]["ExpressionAttributeValues"][":id"]["S"], self.run_job.pk)

    def test_engineering_retries_with_both_images_and_only_publishes_after_validation(self):
        run = self.run_job
        job = {"status": "running", "mode": "Engineering", "design": {}, "original_task": "Make a deck"}
        run.get = MagicMock(return_value=job)
        run.ssm.get_parameter.return_value = {"Parameter": {"Value": "{}"}}
        run.publish = MagicMock()
        root = self.work.parent
        (root / "instructions.md").write_text("instructions")
        (root / "engineering.md").write_text("engineering")
        for index in range(2):
            (root / f"reference-{index}.png").touch()
        work = root / "fresh"
        commands = []

        def command(args, timeout, checkpoint=False):
            commands.append(args)
            if checkpoint:
                slides = [{"type": "content", "asset": "system.png"}]
                (work / "deck.json").write_text(json.dumps({"slides": slides}))
            if len(commands) == 3:
                run.publish.assert_not_called()
                return 1, "Slide 2 overflows"
            return 0, ""

        with patch.multiple(runner, ROOT=root, AUTH=root/"auth", WORK=work), \
                patch.dict(os.environ, MODEL="test", AUTH_KEY="test"), \
                patch.object(runner.shutil, "chown"), patch.object(run, "command", command):
            run.run()
        self.assertEqual(len(commands), 5)
        self.assertEqual(commands[1].count("--image"), 2)
        self.assertEqual(commands[3].count("--image"), 2)
        self.assertIn("Slide 2 overflows", commands[3][-1])
        run.publish.assert_called_once_with(job)
