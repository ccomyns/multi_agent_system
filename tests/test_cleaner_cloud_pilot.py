import unittest
from unittest.mock import patch

from cleaner.cloud_pilot import compute, coordinator


class Pilot(unittest.TestCase):
    @patch.object(coordinator, "write")
    def test_dispatch_requires_real_submission(self, write):
        valid = {
            "tool": "submit_cpu_job",
            "keywords": ["acquired"],
            "rationale": "direct",
        }
        for invalid in (
            {},
            dict(valid, keywords=[]),
            dict(valid, keywords=[".*"]),
            dict(valid, model="other"),
            dict(valid, tool="submit_inference_job"),
        ):
            with self.assertRaises(ValueError):
                coordinator.dispatch("cpu", invalid)
        write.assert_not_called()
        coordinator.dispatch("cpu", valid)
        self.assertEqual(write.call_args.args[0], "cpu")
        self.assertEqual(write.call_args.args[1]["model"], "gpt-6.3-astra")

    @patch.object(
        compute,
        "read",
        return_value=b"<p>Before</p><p>Acquired X, acquired Y.</p><p>After</p>",
    )
    def test_occurrences_stay_distinct(self, read):
        data = {
            "source": {"format": "html", "document_id": "test"},
            "keywords": ["acquired"],
        }
        first, second = compute.parse(data)["matches"]
        self.assertEqual(first["block_ids"], ["b0", "b1", "b2"])
        self.assertNotEqual(first["id"], second["id"])
        self.assertEqual(second["offset"] - first["offset"], 12)
        self.assertEqual(compute.decode(compute.pack(first)), first)

    @patch.object(coordinator, "write")
    @patch.object(coordinator.subprocess, "run")
    def test_refuse_other_login(self, run, write):
        import tempfile

        run.return_value.returncode = 0
        run.return_value.stdout = "Unknown login"
        run.return_value.stderr = ""
        with (
            tempfile.TemporaryDirectory() as path,
            patch.dict(coordinator.os.environ, CODEX_HOME=path),
            patch.object(
                coordinator.subprocess, "check_output", return_value="codex-cli 0.180.0"
            ),
        ):
            coordinator.main()
        self.assertEqual(write.call_args.args[0], "boot_error")
        run.assert_called_once()

    @patch.object(coordinator, "write")
    def test_inference_must_have_bounded_instructions(self, write):
        for instructions in ["", "a" * 2001]:
            with self.assertRaises(ValueError):
                coordinator.dispatch(
                    "inference",
                    {"tool": "submit_inference_job", "instructions": instructions},
                )
        write.assert_not_called()
        coordinator.dispatch(
            "inference",
            {
                "tool": "submit_inference_job",
                "instructions": "Identify completed acquisitions.",
            },
        )
        self.assertEqual(write.call_args.args[0], "inference")

    @patch.object(compute, "read")
    def test_quarantine_citations_outside_the_passage(self, read):
        from cleaner.scripts.extract_acquisitions import recorded

        result = recorded({"messages": [{}, {"content": "Recipe"}]})
        read.side_effect = [
            compute.pack(
                [{"id": "one", "block_ids": ["b0"]}, {"id": "two", "block_ids": ["b2"]}]
            ),
            compute.pack(
                [
                    {"candidate_id": "one", "result": result},
                    {"candidate_id": "two", "result": {"events": []}},
                ]
            ),
        ]
        summary = compute.validate({"candidates": {}, "inference": {}})
        self.assertEqual(summary["checked"], 2)
        self.assertEqual(summary["events"], [])
        self.assertEqual(
            summary["rejected"], [{"candidate_id": "one", "reason": "invalid evidence"}]
        )
