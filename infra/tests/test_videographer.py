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
        self.check_publication(False)

    @unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "requires FFmpeg")
    def test_narration(self):
        self.check_publication(True)

    @unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "requires FFmpeg")
    def test_overrun(self):
        self.check_publication(True, overrun=True)

    @unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "requires FFmpeg")
    def test_mix_failure_publishes_original(self):
        self.check_publication(True, fail_mix=True)

    def test_edit_sources_and_history(self):
        job = self.run_job
        parent = "11111111-1111-4111-8111-111111111111"
        root = "22222222-2222-4222-8222-222222222222"
        completed = dict(type_of_job="videographer", status="completed")
        job.db.get_item.side_effect = [
            {"Item": runner.attrs(**completed, original_task="Second", parent_id=root, revision=1)},
            {"Item": runner.attrs(**completed, original_task="First")},
        ]
        with tempfile.TemporaryDirectory() as tmp, patch.object(runner, "WORK", Path(tmp)):
            job.s3.download_file.side_effect = lambda bucket, key, dest: Path(dest).write_text(key)
            job.prepare_edit(parent)
            source = Path(tmp) / "previous"
            self.assertEqual(json.loads((source / "messages.json").read_text()), ["First", "Second"])
            for name in ("film.mp4", "captions.vtt", "result.json"):
                asset = "film_1.mp4" if name == "film.mp4" else name
                self.assertEqual((source / name).read_text(), f"videos/{parent}/{asset}")

    def test_publish_revision(self):
        job = self.run_job
        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, {"VIDEO_TABLE": "videos"}):
            work = Path(tmp).resolve()
            for name in ("film.mp4", "poster.jpg", "captions.vtt"):
                (work / name).write_bytes(b"test")
            (work / "result.json").write_text(json.dumps(dict(title="Changed", seconds=61, sources=[])))
            with patch.multiple(runner, HOME=work, WORK=work), patch.object(job, "put") as put:
                job.publish(dict(parent_id="prev", original_title="Artico", revision=2, template="motion"), work)
                self.assertEqual(put.call_args_list[0].args[0], f"videos/{job.id}/film_2.mp4")
                self.assertEqual(json.loads(put.call_args_list[-1].args[1])["title"], "Artico_2")
            actions = job.db.transact_write_items.call_args.kwargs["TransactItems"]
            self.assertEqual(actions[2]["Put"]["Item"]["title"]["S"], "Artico_2")
            self.assertEqual(actions[3]["Update"]["Key"]["pk"]["S"], "JOB#prev")
            self.assertIn("attribute_not_exists(next_id)", actions[3]["Update"]["ConditionExpression"])

    def test_provider_errors(self):
        with patch.object(runner.http.client, "HTTPSConnection") as connection:
            response = connection.return_value.getresponse.return_value
            response.status = 401
            response.read.return_value = b'{"detail":{"status":"missing_permissions","message":"private"}}'
            with self.assertRaisesRegex(runner.NarrationError, "Text to Speech") as caught:
                runner.synthesize("secret", "Hello")
            self.assertNotIn("private", str(caught.exception))
            self.assertNotIn("secret", str(caught.exception))
            response.status = 200
            response.getheader.return_value = "audio/mpeg"
            response.read.return_value = b"mp3"
            self.assertEqual(runner.synthesize("secret", "Hello"), b"mp3")
            request = connection.return_value.request.call_args
            self.assertEqual(json.loads(request.kwargs["body"]), {"model_id": "eleven_v4_turbo", "text": "Hello"})

    def test_limit_speech(self):
        self.assertEqual(len(runner.speech_script({"captions":[{"start":0,"end":1,"text":"a"*30}]}, 15)), 1)
        with self.assertRaises(ValueError):
            runner.speech_script({"captions":[{"start":0,"end":1,"text":"a"*221}]}, 15)

    def check_publication(self, narration, overrun=False, fail_mix=False):
        job = self.run_job
        job.db.get_item.return_value = {"Item": runner.attrs(status="running", original_task="Describe motion",
                                                            seconds=15, template="motion", narration=narration)}
        job.ssm.get_parameter.return_value = {"Parameter": {"Value": "{}"}}
        objects = {}
        job.s3.put_object.side_effect = lambda **args: objects.update({args["Key"]: args["Body"]})
        job.s3.head_object.side_effect = lambda **args: {"ContentLength": len(objects[args["Key"]])}
        root = Path(runner.__file__).resolve().parent
        with tempfile.TemporaryDirectory() as tmp, patch.object(runner, "synthesize") as speech:
            home = Path(tmp).resolve()
            work = home / "film"
            if narration:
                # Silent fixture exercises real MP3 decoding and AAC muxing without a paid request.
                speech.return_value = subprocess.check_output([
                    "ffmpeg", "-v", "error", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono",
                    "-t", "2", "-f", "mp3", "pipe:1"])

            def execute(args, timeout, composing=False):
                if composing:
                    self.assertIn("Describe motion", args[-1])
                    self.assertIn("15-second film using the motion", args[-1])
                    self.assertTrue((work / ".agents/skills/videographer/SKILL.md").exists())
                    (work / "video.json").write_text(json.dumps({"title": "Movement", "captions": [
                        {"text": "Watch the pattern change.", "start": 0, "end": 1 if overrun else 5},
                        {"text": "The motion continues.", "start": 7, "end": 12}]}))
                    subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i",
                                    "testsrc=size=1280x720:rate=30:duration=15", "-pix_fmt", "yuv420p",
                                    "-c:v", "libx264", "-preset", "ultrafast", "render.mp4"], check=True, cwd=work)
                elif "--mix" in args and fail_mix:
                    return 1, "Test mixer failure"
                else:
                    subprocess.run([sys.executable, *args[1:]], cwd=work, check=True)
                return 0, ""

            with patch.multiple(runner, ROOT=root, HOME=home, WORK=work, AUTH=home / "auth"), \
                 patch.object(shutil, "chown"), patch.object(job, "install"), \
                 patch.object(job, "command", side_effect=execute), \
                 patch.dict(os.environ, {"MODEL": "test", "VOICE_PARAMETER": "eleven", "AUTH_KEY": "test", "VIDEO_TABLE": "videos"}):
                job.run()
            self.assertEqual(speech.call_count, 2 if narration else 0)
            self.assertEqual(job.ssm.get_parameter.call_count, 2 if narration else 1)
            prefix = f"videos/{job.id}/"
            published = work / "published.mp4"
            published.write_bytes(objects[prefix + "film.mp4"])
            seconds = json.loads(objects[prefix + "result.json"])["seconds"]
            vtt = objects[prefix + "captions.vtt"].decode()
            if overrun:
                self.assertGreater(seconds, 15)
                self.assertIn("00:00:08.", vtt)
                self.assertIn("00:00:02.", vtt)
            else:
                self.assertEqual(seconds, 15)
                self.assertIn("00:00:07.000", vtt)
            if fail_mix:
                self.assertIn("00:00:12.000", vtt)
                self.assertIn("Publishing with captions only", str(job.db.update_item.call_args_list))
            self.assertAlmostEqual(float(finalize.probe(published)["duration"]), seconds, delta=.1)
            codecs = subprocess.check_output(["ffprobe", "-v", "error", "-show_entries",
                "stream=codec_name", "-of", "csv=p=0", published], text=True).splitlines()
            self.assertEqual(codecs, ["h264", "aac"] if narration and not fail_mix else ["h264"])
            if narration and not fail_mix and not overrun:
                (work / "voiced").rename(work / "previous")
                subprocess.run([sys.executable, str(root / "finalize.py"), "15", "--reuse"], cwd=work, check=True)
                self.assertEqual((work / "voiced/captions.vtt").read_text(), vtt)
                def audio(path):
                    return subprocess.check_output(["ffmpeg", "-v", "error", "-i", path,
                                                    "-map", "0:a", "-c", "copy", "-f", "adts", "-"])
                self.assertEqual(audio(published), audio(work / "voiced/film.mp4"))
        self.assertEqual({Path(k).name for k in objects}, {"film.mp4", "poster.jpg", "captions.vtt", "result.json"})
        actions = job.db.transact_write_items.call_args.kwargs["TransactItems"]
        self.assertEqual(actions[2]["Put"]["Item"]["id"]["S"], job.id)
        self.assertEqual(int(actions[2]["Put"]["Item"]["seconds"]["N"]), seconds)
        self.assertEqual(actions[0]["Update"]["ExpressionAttributeValues"][":end"]["S"], "completed")
