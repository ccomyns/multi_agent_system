variable "slide_builder_timeout_minutes" {
  type    = number
  default = 60
  validation {
    condition     = var.slide_builder_timeout_minutes >= 10 && var.slide_builder_timeout_minutes <= 120 && floor(var.slide_builder_timeout_minutes) == var.slide_builder_timeout_minutes
    error_message = "Select a whole number of minutes from 10 through 120."
  }
}

locals {
  slide_runtime_dir = "${path.module}/runtime/orch_slide_builder"
  slide_renderer    = "${path.module}/../admin/app/slides"
  slide_references  = "${path.module}/../slide_templates/engineering"
  slide_sources = merge(
    { for name in ["runner.py", "render.cjs", "instructions.md", "engineering.md", "package.json", "package-lock.json"] :
    name => file("${local.slide_runtime_dir}/${name}") },
    { for name in ["native-slide.tsx", "native-slide.module.css", "schema.ts"] :
    name => file("${local.slide_renderer}/${name}") },
    { for i, name in sort(tolist(fileset(local.slide_references, "*.png"))) :
    "reference-${i}.b64" => filebase64("${local.slide_references}/${name}") }
  )
}

data "archive_file" "slide_runtime" {
  type        = "zip"
  output_path = "${path.module}/slide-builder-runtime.zip"
  dynamic "source" {
    for_each = local.slide_sources
    content {
      filename = source.key
      content  = source.value
    }
  }
}

resource "aws_s3_object" "slide_runtime" {
  bucket                 = aws_s3_bucket.agent_workspace.id
  key                    = "system/runtime/slide-builder/${data.archive_file.slide_runtime.output_sha256}/runtime.zip"
  source                 = data.archive_file.slide_runtime.output_path
  source_hash            = data.archive_file.slide_runtime.output_base64sha256
  content_type           = "application/zip"
  server_side_encryption = "AES256"
}

resource "aws_s3_bucket" "slide_decks" {
  bucket = "${var.project_name}-decks-${data.aws_caller_identity.current.account_id}-${random_id.suffix.hex}"
}
resource "aws_s3_bucket_public_access_block" "slide_decks" {
  bucket                  = aws_s3_bucket.slide_decks.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}
resource "aws_s3_bucket_versioning" "slide_decks" {
  bucket = aws_s3_bucket.slide_decks.id
  versioning_configuration {
    status = "Enabled"
  }
}
resource "aws_s3_bucket_server_side_encryption_configuration" "slide_decks" {
  bucket = aws_s3_bucket.slide_decks.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}
resource "aws_dynamodb_table" "slide_decks" {
  name         = "${var.project_name}-slide-decks"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "id"
  attribute {
    name = "id"
    type = "S"
  }
  point_in_time_recovery {
    enabled = true
  }
}

resource "aws_iam_role" "slide_builder" {
  name               = "${var.project_name}-slide-builder"
  assume_role_policy = aws_iam_role.software_builder_orchestrator.assume_role_policy
}
resource "aws_iam_instance_profile" "slide_builder" {
  name = aws_iam_role.slide_builder.name
  role = aws_iam_role.slide_builder.name
}
resource "aws_iam_role_policy" "slide_builder" {
  role = aws_iam_role.slide_builder.id
  name = "slide-builder-runtime"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = ["s3:GetObject"], Resource = "${aws_s3_bucket.agent_workspace.arn}/system/runtime/slide-builder/*" },
      { Effect = "Allow", Action = ["s3:PutObject", "s3:GetObject"], Resource = ["${aws_s3_bucket.slide_decks.arn}/decks/*", "${aws_s3_bucket.slide_decks.arn}/checkpoints/*"] },
      { Effect = "Allow", Action = ["dynamodb:GetItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem"], Resource = aws_dynamodb_table.jobs.arn },
      { Effect = "Allow", Action = ["dynamodb:PutItem"], Resource = aws_dynamodb_table.slide_decks.arn },
      { Effect = "Allow", Action = ["ssm:GetParameter", "ssm:PutParameter"], Resource = "arn:${data.aws_partition.current.partition}:ssm:${var.aws_region}:${data.aws_caller_identity.current.account_id}:parameter${local.codex_auth_ssm_parameter_name}" }
    ]
  })
}

resource "aws_iam_user_policy" "slide_admin" {
  user = aws_iam_user.admin_server.name
  name = "slide-library"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = "iam:PassRole", Resource = aws_iam_role.slide_builder.arn, Condition = { StringEquals = { "iam:PassedToService" = "ec2.amazonaws.com" } } },
      { Effect = "Allow", Action = ["dynamodb:GetItem", "dynamodb:Scan", "dynamodb:UpdateItem"], Resource = aws_dynamodb_table.slide_decks.arn },
      { Effect = "Allow", Action = "s3:GetObject", Resource = "${aws_s3_bucket.slide_decks.arn}/decks/*" },
      { Effect = "Allow", Action = "s3:PutObject", Resource = "${aws_s3_bucket.slide_decks.arn}/decks/*/versions/*/deck.json" }
    ]
  })
}

resource "aws_launch_template" "slide_builder" {
  name_prefix                          = "${var.project_name}-slide-builder-"
  image_id                             = local.software_builder_orchestrator_ami_id
  instance_type                        = var.orchestrator_instance_type
  instance_initiated_shutdown_behavior = "terminate"
  update_default_version               = true
  iam_instance_profile {
    name = aws_iam_instance_profile.slide_builder.name
  }
  network_interfaces {
    associate_public_ip_address = true
    delete_on_termination       = true
    device_index                = 0
    security_groups             = [aws_security_group.instances.id]
    subnet_id                   = aws_subnet.public.id
  }
  metadata_options {
    http_tokens            = "required"
    instance_metadata_tags = "enabled"
    http_endpoint          = "enabled"
  }
  block_device_mappings {
    device_name = data.aws_ami.ubuntu_2404.root_device_name
    ebs {
      delete_on_termination = true
      encrypted             = true
      volume_size           = var.orchestrator_root_volume_size_gb
      volume_type           = "gp3"
    }
  }
  user_data = base64encode(templatefile("${local.slide_runtime_dir}/bootstrap.sh.tftpl", {
    region       = var.aws_region
    auth         = local.codex_auth_ssm_parameter_name
    jobs         = aws_dynamodb_table.jobs.name
    table        = aws_dynamodb_table.slide_decks.name
    bucket       = aws_s3_bucket.slide_decks.id
    workspace    = aws_s3_bucket.agent_workspace.id
    key          = aws_s3_object.slide_runtime.key
    hash         = data.archive_file.slide_runtime.output_sha256
    minutes      = var.slide_builder_timeout_minutes
    model        = var.media_builder_model
    update_codex = file("${path.module}/runtime/update-media-codex.sh")
  }))
  depends_on = [aws_iam_role_policy.slide_builder]
}

output "slide_builder_admin_environment" {
  value = {
    SLIDE_DECKS_TABLE_NAME           = aws_dynamodb_table.slide_decks.name
    SLIDE_DECKS_BUCKET_NAME          = aws_s3_bucket.slide_decks.id
    SLIDE_BUILDER_LAUNCH_TEMPLATE_ID = aws_launch_template.slide_builder.id
  }
}
