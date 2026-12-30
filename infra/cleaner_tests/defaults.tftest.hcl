mock_provider "aws" {}
mock_provider "archive" {}
mock_provider "random" {}
variables {
  github_organization               = "example"
  github_writer_app_client_id       = "mockclientid"
  software_builder_git_author_name  = "Test"
  software_builder_git_author_email = "test@example.org"
  vercel_team_id                    = "team_mock"
  vercel_team_slug                  = "mock"
}
run "disabled" {
  command = plan
  plan_options {
    target = [aws_iam_role.cleaner, aws_batch_compute_environment.cleaner, aws_lambda_function.cleaner_recovery]
  }
  assert {
    condition     = length(aws_iam_role.cleaner) == 0 && length(aws_batch_compute_environment.cleaner) == 0 && length(aws_lambda_function.cleaner_recovery) == 0
    error_message = "Cleaner must be off by default."
  }
}
run "scoped" {
  command = plan
  variables {
    cleaner = {
      private_subnet_ids = ["subnet-12345678"]
      worker_image       = "123456789123.dkr.ecr.us-east-1.amazonaws.com/cleaner@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
      recovery_image     = "123456789123.dkr.ecr.us-east-1.amazonaws.com/reaper@sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
      data_root          = "test/tenant"
      broker_url         = "https://broker.example.org"
      db_secret_arn      = "arn:aws:secretsmanager:us-east-1:123456789123:secret:test"
      alert_topic_arn    = "arn:aws:sns:us-east-1:123456789123:test"
    }
  }
  plan_options {
    target = [aws_iam_role.cleaner, aws_batch_compute_environment.cleaner, aws_iam_role_policy.cleaner_recovery]
  }
  assert {
    condition     = length(aws_iam_role.cleaner) == 4 && aws_batch_compute_environment.cleaner["main"].compute_resources[0].max_vcpus == 4 && !strcontains(jsonencode(local.cleaner_management["main"]), "batch:SubmitJob")
    error_message = "Separate task roles, cap vCPU and keep recovery unable to submit."
  }
}
