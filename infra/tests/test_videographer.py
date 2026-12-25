import sys
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import Mock, patch

from infra.runtime.videographer import clips, finalize, runner


class VideoTest(unittest.TestCase):
    def test_footage(self):
        self.assertTrue(clips.allowed({"license": "Creative Commons Attribution license (reuse allowed)"}))
        for license in (None, "Standard YouTube License", "CC BY-ND", "CC BY-NC"):
            with patch.object(clips, "lookup", return_value={"license": license}), patch.object(clips, "run") as fetch:
                with self.assertRaises(ValueError):
                    clips.main("fetch", "abcdefghijk")
                fetch.assert_not_called()

    def test_metadata(self):
        cue = {"text": "A < B", "start": 0, "end": 3}
        data = {"title": "Test", "captions": [cue]}
        self.assertIn("A &lt; B", finalize.metadata(data, 15)[1])
        with self.assertRaises(ValueError):
            finalize.metadata(data, 2)
        with self.assertRaises(ValueError):
            finalize.metadata(dict(data, captions=[cue, cue]), 15)
        with self.assertRaises(ValueError):
            finalize.metadata(dict(data, sources=[dict(url="javascript:alert(1)", credit="x")]), 15)

    def setUp(self):
        clients = {name: Mock() for name in ["dynamodb", "ssm", "s3"]}
        with patch.object(runner.boto3, "client", side_effect=clients.get), patch.dict(os.environ, {
            "JOB_ID": "abcd1234-1234-1234-1234-123456789012", "JOBS_TABLE": "jobs", "TIME_LIMIT": "3600",
            "INSTANCE_ID": "i-test", "VIDEO_BUCKET": "videos",
        }):
            self.run_job = runner.Run()

    def test_failure(self):
        job = self.run_job
        job.finish(reason="Unavailable")
        actions = job.db.transact_write_items.call_args.kwargs["TransactItems"]
        self.assertEqual(len(actions), 2)
        self.assertEqual(actions[1]["Delete"]["ExpressionAttributeValues"][":id"]["S"], job.pk)
        self.assertEqual(actions[0]["Update"]["ExpressionAttributeValues"][":end"]["S"], "failed")
        with self.assertRaises(ValueError):
            job.s3.head_object.return_value = {"ContentLength": 1}
            job.put("x", b"abc")
        job.db.transact_write_items.assert_called_once()

    @unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "requires FFmpeg")
    def test_prompt_to_publication(self):
        job = self.run_job
        job.db.get_item.return_value = {"Item": runner.attrs(status="running", original_task="Describe motion",
                                                            seconds=15, template="motion")}
        job.ssm.get_parameter.return_value = {"Parameter": {"Value": "{}"}}
        objects = {}
        job.s3.put_object.side_effect = lambda **args: objects.update({args["Key"]: args["Body"]})
        job.s3.head_object.side_effect = lambda **args: {"ContentLength": len(objects[args["Key"]])}
        root = Path(runner.__file__).resolve().parent
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp).resolve()
            work = home / "film"

            def execute(args, timeout, composing=False):
                if composing:
                    self.assertIn("Describe motion", args[-1])
                    self.assertIn("15-second film using the motion", args[-1])
                    self.assertTrue((work / ".agents/skills/videographer/SKILL.md").exists())
                    (work / "video.json").write_text(json.dumps({"title": "Movement", "captions": [
                        {"text": "Watch the pattern change.", "start": 0, "end": 5}]}))
                    subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i",
                                    "testsrc=size=1280x720:rate=30:duration=15", "-pix_fmt", "yuv420p",
                                    "-c:v", "libx264", "-preset", "ultrafast", "render.mp4"], check=True, cwd=work)
                else:
                    subprocess.run([sys.executable, *args[1:]], cwd=work, check=True)
                return 0, ""

            with patch.multiple(runner, ROOT=root, HOME=home, WORK=work, AUTH=home / "auth"), \
                 patch.object(shutil, "chown"), patch.object(job, "install"), \
                 patch.object(job, "command", side_effect=execute), \
                 patch.dict(os.environ, {"MODEL": "test", "AUTH_KEY": "test", "VIDEO_TABLE": "videos"}):
                job.run()
        self.assertEqual({Path(k).name for k in objects}, {"film.mp4", "poster.jpg", "captions.vtt", "result.json"})
        actions = job.db.transact_write_items.call_args.kwargs["TransactItems"]
        self.assertEqual(actions[2]["Put"]["Item"]["id"]["S"], job.id)
        self.assertEqual(actions[0]["Update"]["ExpressionAttributeValues"][":end"]["S"], "completed")
