locals {
  voice_parameter   = "/${var.project_name}/videographer/elevenlabs-api-key"
  video_runtime_dir = "${path.module}/runtime/videographer"
  video_sources = {
    for name in ["runner.py", "finalize.py", "capture.cjs", "clips.py", "videographer/SKILL.md"] :
    name => file("${local.video_runtime_dir}/${name}")
  }
}

data "archive_file" "video_runtime" {
  type        = "zip"
  output_path = "${path.module}/videographer-runtime.zip"
  dynamic "source" {
    for_each = local.video_sources
    content {
      filename = source.key
      content  = source.value
    }
  }
}

resource "aws_s3_object" "video_runtime" {
  lifecycle {
    create_before_destroy = true
  }
  bucket                 = aws_s3_bucket.agent_workspace.id
  key                    = "system/runtime/videographer/${data.archive_file.video_runtime.output_sha256}/runtime.zip"
  source                 = data.archive_file.video_runtime.output_path
  source_hash            = data.archive_file.video_runtime.output_base64sha256
  content_type           = "application/zip"
  server_side_encryption = "AES256"
}

resource "aws_s3_bucket" "videos" {
  bucket = "${var.project_name}-videos-${data.aws_caller_identity.current.account_id}-${random_id.suffix.hex}"
}
resource "aws_s3_bucket_public_access_block" "videos" {
  bucket                  = aws_s3_bucket.videos.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}
resource "aws_s3_bucket_versioning" "videos" {
  bucket = aws_s3_bucket.videos.id
  versioning_configuration {
    status = "Enabled"
  }
}
resource "aws_s3_bucket_server_side_encryption_configuration" "videos" {
  bucket = aws_s3_bucket.videos.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}
resource "aws_dynamodb_table" "videos" {
  name         = "${var.project_name}-videos"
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

resource "aws_iam_role" "videographer" {
  name               = "${var.project_name}-videographer"
  assume_role_policy = aws_iam_role.software_builder_orchestrator.assume_role_policy
}
resource "aws_iam_instance_profile" "videographer" {
  name = aws_iam_role.videographer.name
  role = aws_iam_role.videographer.name
}
resource "aws_iam_role_policy" "videographer" {
  role = aws_iam_role.videographer.id
  name = "videographer-runtime"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = ["s3:GetObject"], Resource = "${aws_s3_bucket.agent_workspace.arn}/system/runtime/videographer/*" },
      { Effect = "Allow", Action = ["s3:PutObject", "s3:GetObject"], Resource = "${aws_s3_bucket.videos.arn}/videos/*" },
      { Effect = "Allow", Action = ["dynamodb:GetItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem"], Resource = aws_dynamodb_table.jobs.arn },
      { Effect = "Allow", Action = ["dynamodb:PutItem"], Resource = aws_dynamodb_table.videos.arn },
      { Effect = "Allow", Action = "ssm:GetParameter", Resource = "arn:${data.aws_partition.current.partition}:ssm:${var.aws_region}:${data.aws_caller_identity.current.account_id}:parameter${local.voice_parameter}" },
      { Effect = "Allow", Action = ["ssm:GetParameter", "ssm:PutParameter"], Resource = "arn:${data.aws_partition.current.partition}:ssm:${var.aws_region}:${data.aws_caller_identity.current.account_id}:parameter${local.codex_auth_ssm_parameter_name}" }
    ]
  })
}

resource "aws_iam_user_policy" "video_admin" {
  user = aws_iam_user.admin_server.name
  name = "video-library"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = "iam:PassRole", Resource = aws_iam_role.videographer.arn, Condition = { StringEquals = { "iam:PassedToService" = "ec2.amazonaws.com" } } },
      { Effect = "Allow", Action = ["dynamodb:GetItem", "dynamodb:Scan"], Resource = aws_dynamodb_table.videos.arn },
      { Effect = "Allow", Action = "s3:GetObject", Resource = "${aws_s3_bucket.videos.arn}/videos/*" },
    ]
  })
}

resource "aws_launch_template" "videographer" {
  name_prefix                          = "${var.project_name}-videographer-"
  image_id                             = local.software_builder_orchestrator_ami_id
  instance_type                        = var.orchestrator_instance_type
  instance_initiated_shutdown_behavior = "terminate"
  update_default_version               = true
  iam_instance_profile {
    name = aws_iam_instance_profile.videographer.name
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
      volume_size           = max(40, var.orchestrator_root_volume_size_gb)
      volume_type           = "gp3"
    }
  }
  user_data = base64encode(templatefile("${local.video_runtime_dir}/bootstrap.sh.tftpl", {
    region          = var.aws_region
    voice_parameter = local.voice_parameter
    auth            = local.codex_auth_ssm_parameter_name
    jobs            = aws_dynamodb_table.jobs.name
    table           = aws_dynamodb_table.videos.name
    bucket          = aws_s3_bucket.videos.id
    workspace       = aws_s3_bucket.agent_workspace.id
    key             = aws_s3_object.video_runtime.key
    hash            = data.archive_file.video_runtime.output_sha256
    minutes         = 60
    model           = var.media_builder_model
    update_codex    = file("${path.module}/runtime/update-media-codex.sh")
  }))
  depends_on = [aws_iam_role_policy.videographer]
}

output "videographer_admin_environment" {
  value = {
    VIDEOS_TABLE_NAME               = aws_dynamodb_table.videos.name
    VIDEOS_BUCKET_NAME              = aws_s3_bucket.videos.id
    VIDEOGRAPHER_LAUNCH_TEMPLATE_ID = aws_launch_template.videographer.id
  }
}
