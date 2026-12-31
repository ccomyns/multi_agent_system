from __future__ import annotations

import unittest
from pathlib import Path


INFRA_ROOT = Path(__file__).resolve().parents[1]


class SubagentTerminationInfrastructureTests(unittest.TestCase):
    def test_terraform_manages_dedicated_terminator_lambda(self) -> None:
        lambda_tf = (INFRA_ROOT / "lambda.tf").read_text(encoding="utf-8")
        iam_tf = (INFRA_ROOT / "iam.tf").read_text(encoding="utf-8")

        self.assertIn('resource "aws_lambda_function" "subagent_terminator"', lambda_tf)
        self.assertIn('source_file = "${path.module}/../src/subagent_terminator/handler.py"', lambda_tf)
        self.assertIn('principal      = "s3.amazonaws.com"', lambda_tf)
        self.assertIn('resource "aws_iam_role" "subagent_terminator"', iam_tf)
        self.assertIn('"ec2:ResourceTag/ManagedBy" = "subagent-manager"', iam_tf)
        self.assertIn('"s3:GetObjectVersion"', iam_tf)

    def test_software_uses_s3_termination_without_a_periodic_sweep(self):
        software_tf = (INFRA_ROOT / "software_subagents.tf").read_text()
        storage_tf = (INFRA_ROOT / "storage.tf").read_text()
        lambda_tf = (INFRA_ROOT / "lambda.tf").read_text()
        self.assertNotIn("schedule_expression", software_tf)
        self.assertNotIn("software_reconcile", software_tf)
        self.assertNotIn("dynamodb:Scan", software_tf)
        self.assertIn('filter_suffix       = "_runtime/termination/request.json"', storage_tf)
        self.assertIn('resource "aws_lambda_permission" "global_memory_termination_requests"', lambda_tf)
        self.assertIn('resource "aws_cloudwatch_event_rule" "subagent_terminated"', lambda_tf)

    def test_agent_image_versions_pin_current_codex(self) -> None:
        variables_tf = (INFRA_ROOT / "variables.tf").read_text(encoding="utf-8")
        agent_block = variables_tf.split('variable "agent_image_version"', 1)[1].split(
            "variable ", 1
        )[0]

        self.assertIn('default     = "1.1.7"', agent_block)
        for variable, version in (
            ("codex_cli_version", "0.180.0"),
            ("software_builder_orchestrator_image_version", "1.0.5"),
        ):
            block = variables_tf.split(f'variable "{variable}"', 1)[1].split("variable ", 1)[0]
            self.assertIn(f'default     = "{version}"', block)

    def test_agent_core_runs_duckdb_installer_with_bash(self) -> None:
        images_tf = (INFRA_ROOT / "images.tf").read_text(encoding="utf-8")

        self.assertIn("HOME=/root bash /tmp/install-duckdb.sh", images_tf)
        self.assertNotIn("HOME=/root sh /tmp/install-duckdb.sh", images_tf)


if __name__ == "__main__":
    unittest.main()
