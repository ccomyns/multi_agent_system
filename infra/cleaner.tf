# No new infrastructure unless an operator supplies a complete, approved deployment.
variable "cleaner" {
  default = null
  type = object({
    private_subnet_ids = list(string)
    worker_image       = string
    recovery_image     = string
    broker_url         = string
    data_root          = string
    db_secret_arn      = string
    alert_topic_arn    = string
    max_vcpus          = optional(number, 4)
    retention_days     = optional(number, 14)
  })
  validation {
    condition = var.cleaner == null ? true : (
      length(var.cleaner.private_subnet_ids) > 0 &&
      alltrue([for image in [var.cleaner.worker_image, var.cleaner.recovery_image] : can(regex("@sha256:[a-f0-9]{64}$", image))]) &&
      can(regex("^https://[^/]+$", var.cleaner.broker_url)) &&
      can(regex("^[a-zA-Z0-9_-]+(/[a-zA-Z0-9_-]+)*$", var.cleaner.data_root)) &&
      var.cleaner.max_vcpus >= 1 && var.cleaner.max_vcpus <= 32
    )
    error_message = "Supply private subnets, digest-pinned images, an HTTPS origin, a scoped prefix and 1–32 vCPUs."
  }
}
locals {
  cleaner       = var.cleaner == null ? {} : { main = var.cleaner }
  cleaner_name  = "${var.project_name}-cleaner"
  cleaner_trust = { for name, principal in { execution = "ecs-tasks", application = "ecs-tasks", recovery = "lambda", control = "ecs-tasks" } : name => principal if var.cleaner != null }
}
resource "aws_iam_role" "cleaner" {
  for_each           = local.cleaner_trust
  name               = "${local.cleaner_name}-${each.key}"
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Action = "sts:AssumeRole", Principal = { Service = "${each.value}.amazonaws.com" } }] })
}
resource "aws_cloudwatch_log_group" "cleaner" {
  for_each          = local.cleaner
  name              = "/aws/batch/${local.cleaner_name}"
  retention_in_days = each.value.retention_days
}
resource "aws_cloudwatch_log_group" "cleaner_recovery" {
  for_each          = local.cleaner
  name              = "/aws/lambda/${local.cleaner_name}-recovery"
  retention_in_days = each.value.retention_days
}
resource "aws_iam_role_policy" "cleaner_execution" {
  for_each = local.cleaner
  role     = aws_iam_role.cleaner["execution"].id
  policy = jsonencode({ Version = "2012-10-17", Statement = [
    { Effect = "Allow", Action = ["ecr:GetAuthorizationToken"], Resource = "*" },
    { Effect = "Allow", Action = ["ecr:BatchGetImage", "ecr:GetDownloadUrlForLayer", "ecr:BatchCheckLayerAvailability"], Resource = "arn:aws:ecr:${var.aws_region}:${data.aws_caller_identity.current.account_id}:repository/${split("@", join("/", slice(split("/", each.value.worker_image), 1, length(split("/", each.value.worker_image)))))[0]}" },
    { Effect = "Allow", Action = ["logs:CreateLogStream", "logs:PutLogEvents"], Resource = "${aws_cloudwatch_log_group.cleaner[each.key].arn}:*" }
  ] })
}
resource "aws_security_group" "cleaner" {
  for_each    = local.cleaner
  name_prefix = "${local.cleaner_name}-"
  vpc_id      = aws_vpc.main.id
  egress {
    protocol    = "tcp"
    from_port   = 443
    to_port     = 443
    cidr_blocks = ["0.0.0.0/0"]
  }
}
resource "aws_batch_compute_environment" "cleaner" {
  for_each = local.cleaner
  name     = local.cleaner_name
  type     = "MANAGED"
  compute_resources {
    type               = "FARGATE"
    max_vcpus          = each.value.max_vcpus
    subnets            = each.value.private_subnet_ids
    security_group_ids = [aws_security_group.cleaner[each.key].id]
  }
}
resource "aws_batch_job_queue" "cleaner" {
  for_each = local.cleaner
  name     = local.cleaner_name
  priority = 1
  state    = "ENABLED"
  compute_environment_order {
    order               = 1
    compute_environment = aws_batch_compute_environment.cleaner[each.key].arn
  }
}
resource "aws_batch_job_definition" "cleaner" {
  for_each              = local.cleaner
  name                  = local.cleaner_name
  type                  = "container"
  platform_capabilities = ["FARGATE"]
  retry_strategy { attempts = 1 }
  timeout { attempt_duration_seconds = 3600 }
  container_properties = jsonencode({
    image                = each.value.worker_image
    executionRoleArn     = aws_iam_role.cleaner["execution"].arn
    jobRoleArn           = aws_iam_role.cleaner["application"].arn
    resourceRequirements = [{ type = "VCPU", value = "1" }, { type = "MEMORY", value = "4096" }]
    networkConfiguration = { assignPublicIp = "DISABLED" }
    logConfiguration = { logDriver = "awslogs", options = {
      awslogs-group         = aws_cloudwatch_log_group.cleaner[each.key].name
      awslogs-region        = var.aws_region
      awslogs-stream-prefix = "cpu"
    } }
  })
}
locals {
  cleaner_environment = { for k, v in local.cleaner : k => {
    CLEANER_QUEUE      = aws_batch_job_queue.cleaner[k].arn
    CLEANER_DEFINITION = aws_batch_job_definition.cleaner[k].arn
    CLEANER_IMAGE      = v.worker_image
    CLEANER_DB_SECRET  = v.db_secret_arn
    CLEANER_ROOT       = v.data_root
    CLEANER_BUCKET     = aws_s3_bucket.shared_data.bucket
    CLEANER_BROKER     = v.broker_url
  } }
  cleaner_management = { for k, v in local.cleaner : k => [
    { Effect = "Allow", Action = ["secretsmanager:GetSecretValue"], Resource = [v.db_secret_arn] },
    { Effect = "Allow", Action = ["batch:ListJobs", "batch:DescribeJobs"], Resource = "*" },
    { Effect = "Allow", Action = ["batch:TerminateJob"], Resource = "arn:aws:batch:${var.aws_region}:${data.aws_caller_identity.current.account_id}:job/*", Condition = { StringEquals = { "aws:ResourceTag/Cleaner" = local.cleaner_name } } }
  ] }
}
resource "aws_iam_role_policy" "cleaner_control" {
  for_each = local.cleaner
  role     = aws_iam_role.cleaner["control"].id
  policy = jsonencode({ Version = "2012-10-17", Statement = concat(local.cleaner_management[each.key], [
    { Effect = "Allow", Action = ["ssm:GetParameter"], Resource = "arn:aws:ssm:${var.aws_region}:${data.aws_caller_identity.current.account_id}:parameter/financial-research-agents/cleaner/openrouter-api-key" },
    { Effect = "Allow", Action = ["batch:SubmitJob"], Resource = [aws_batch_job_queue.cleaner[each.key].arn, aws_batch_job_definition.cleaner[each.key].arn] },
    { Effect = "Allow", Action = ["iam:PassRole"], Resource = [aws_iam_role.cleaner["execution"].arn, aws_iam_role.cleaner["application"].arn], Condition = { StringEquals = { "iam:PassedToService" = "ecs-tasks.amazonaws.com" } } },
    { Effect = "Allow", Action = ["s3:GetObject", "s3:GetObjectVersion"], Resource = "${aws_s3_bucket.shared_data.arn}/${each.value.data_root}/*", Condition = { Bool = { "aws:SecureTransport" = "true" } } },
    { Effect = "Allow", Action = ["s3:PutObject"], Resource = [for p in ["jobs", "cleaned"] : "${aws_s3_bucket.shared_data.arn}/${each.value.data_root}/${p}/*"], Condition = { Bool = { "aws:SecureTransport" = "true" } } }
  ]) })
}
resource "aws_iam_role_policy" "cleaner_recovery" {
  for_each = local.cleaner
  role     = aws_iam_role.cleaner["recovery"].id
  policy = jsonencode({ Version = "2012-10-17", Statement = concat(local.cleaner_management[each.key], [
    { Effect = "Allow", Action = ["ec2:CreateNetworkInterface", "ec2:DescribeNetworkInterfaces", "ec2:DescribeSubnets", "ec2:DeleteNetworkInterface", "ec2:AssignPrivateIpAddresses", "ec2:UnassignPrivateIpAddresses"], Resource = "*" },
    { Effect = "Allow", Action = ["logs:CreateLogStream", "logs:PutLogEvents"], Resource = "${aws_cloudwatch_log_group.cleaner_recovery[each.key].arn}:*" }
  ]) })
}
resource "aws_security_group" "cleaner_control" {
  for_each    = local.cleaner
  vpc_id      = aws_vpc.main.id
  name_prefix = "${local.cleaner_name}-control-"
  egress {
    protocol    = "tcp"
    from_port   = 443
    to_port     = 443
    cidr_blocks = ["0.0.0.0/0"]
  }
  egress {
    protocol        = "tcp"
    from_port       = 5432
    to_port         = 5432
    security_groups = [aws_security_group.shared_data.id]
  }
}
resource "aws_vpc_security_group_ingress_rule" "cleaner_control" {
  for_each                     = local.cleaner
  security_group_id            = aws_security_group.shared_data.id
  referenced_security_group_id = aws_security_group.cleaner_control[each.key].id
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
}
resource "aws_lambda_function" "cleaner_recovery" {
  for_each      = local.cleaner
  function_name = "${local.cleaner_name}-recovery"
  role          = aws_iam_role.cleaner["recovery"].arn
  package_type  = "Image"
  image_uri     = each.value.recovery_image
  memory_size   = 512
  timeout       = 55
  vpc_config {
    subnet_ids         = each.value.private_subnet_ids
    security_group_ids = [aws_security_group.cleaner_control[each.key].id]
  }
  environment { variables = local.cleaner_environment[each.key] }
  depends_on = [aws_iam_role_policy.cleaner_recovery]
}
resource "aws_cloudwatch_event_rule" "cleaner" {
  for_each            = local.cleaner
  name                = "${local.cleaner_name}-recovery"
  schedule_expression = "rate(1 minute)"
}
resource "aws_lambda_permission" "cleaner" {
  for_each      = local.cleaner
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.cleaner_recovery[each.key].function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.cleaner[each.key].arn
}
resource "aws_cloudwatch_event_target" "cleaner" {
  for_each = local.cleaner
  rule     = aws_cloudwatch_event_rule.cleaner[each.key].name
  arn      = aws_lambda_function.cleaner_recovery[each.key].arn
}
resource "aws_cloudwatch_log_metric_filter" "cleaner" {
  for_each       = local.cleaner
  name           = "CleanerRecovery"
  pattern        = "?ERROR ?Error"
  log_group_name = aws_cloudwatch_log_group.cleaner_recovery[each.key].name
  metric_transformation {
    name          = "RecoveryErrors"
    namespace     = local.cleaner_name
    value         = "1"
    default_value = "0"
  }
}
resource "aws_cloudwatch_metric_alarm" "cleaner" {
  for_each            = local.cleaner
  alarm_name          = "${local.cleaner_name}-recovery"
  comparison_operator = "GreaterThanOrEqualToThreshold"
  threshold           = 1
  evaluation_periods  = 1
  period              = 300
  statistic           = "Sum"
  namespace           = local.cleaner_name
  metric_name         = "RecoveryErrors"
  treat_missing_data  = "breaching"
  alarm_actions       = [each.value.alert_topic_arn]
}
output "cleaner_runtime" {
  value = { for k, v in local.cleaner_environment : k => { environment = v, control_role = aws_iam_role.cleaner["control"].arn, control_security_group = aws_security_group.cleaner_control[k].id, log_group = aws_cloudwatch_log_group.cleaner[k].name } }
}
