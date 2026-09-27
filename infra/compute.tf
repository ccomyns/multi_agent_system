locals {
  codex_auth_ssm_parameter_name = coalesce(
    var.codex_auth_ssm_parameter_name,
    "/${var.project_name}/codex/auth-json"
  )

  orchestrator_environment_bootstrap = <<-EOT
    #!/bin/bash
    set -euo pipefail

    install -d -m 0755 /etc/multi-agent
    install -d -o root -g multi-agent -m 0750 /var/log/multi-agent
    install -o root -g multi-agent -m 0640 /dev/null \
      /var/log/multi-agent/orchestrator-bootstrap.log
    install -o multi-agent -g multi-agent -m 0600 /dev/null \
      /var/log/multi-agent/orchestrator-codex.log
    install -o multi-agent -g multi-agent -m 0600 /dev/null \
      /var/log/multi-agent/orchestrator-software-codex.log
    exec > >(tee -a /var/log/multi-agent/orchestrator-bootstrap.log \
      | logger -t multi-agent-orchestrator-bootstrap -s 2>/dev/console) 2>&1

    token="$(curl -fsS -X PUT \
      -H 'X-aws-ec2-metadata-token-ttl-seconds: 21600' \
      http://169.254.169.254/latest/api/token)"
    instance_id="$(curl -fsS \
      -H "X-aws-ec2-metadata-token: $token" \
      http://169.254.169.254/latest/meta-data/instance-id)"

    job_id="$(curl -fsS \
      -H "X-aws-ec2-metadata-token: $token" \
      http://169.254.169.254/latest/meta-data/tags/instance/JobId)"

    type_of_job="$(curl -fsS \
      -H "X-aws-ec2-metadata-token: $token" \
      http://169.254.169.254/latest/meta-data/tags/instance/TypeOfJob)"

    cat > /etc/multi-agent/orchestrator.env <<ENV
    AWS_DEFAULT_REGION=${var.aws_region}
    AWS_REGION=${var.aws_region}
    FUNCTION_NAME=${aws_lambda_function.subagent_manager.function_name}
    AGENT_WORKSPACE_BUCKET_NAME=${aws_s3_bucket.agent_workspace.id}
    GLOBAL_MEMORY_BUCKET_NAME=${aws_s3_bucket.global_memory.id}
    JOBS_TABLE_NAME=${aws_dynamodb_table.jobs.name}
    GITHUB_TOKEN_BROKER_FUNCTION_NAME=${aws_lambda_function.github_token_broker.function_name}
    JOB_ID=$job_id
    TYPE_OF_JOB=$type_of_job
    ORCHESTRATOR_INSTANCE_ID=$instance_id
    CODEX_AUTH_SSM_PARAMETER_NAME=${local.codex_auth_ssm_parameter_name}
    BOOTSTRAP_LOG_PATH=/var/log/multi-agent/orchestrator-bootstrap.log
    CODEX_LOG_PATH=/var/log/multi-agent/orchestrator-codex.log
    SOFTWARE_BUILDER_CODEX_LOG_PATH=/var/log/multi-agent/orchestrator-software-codex.log
    ENV
    chown root:multi-agent /etc/multi-agent/orchestrator.env
    chmod 0640 /etc/multi-agent/orchestrator.env
  EOT

  orchestrator_bootstrap = <<-EOT
    ${local.orchestrator_environment_bootstrap}

    expected_subagent_count="$(curl -fsS \
      -H "X-aws-ec2-metadata-token: $token" \
      http://169.254.169.254/latest/meta-data/tags/instance/ExpectedSubagentCount)"
    [[ "$expected_subagent_count" =~ ^[1-9][0-9]*$ ]]

    cat >> /etc/multi-agent/orchestrator.env <<ENV
    EXPECTED_SUBAGENT_COUNT=$expected_subagent_count
    ORCHESTRATOR_MODEL=${var.orchestrator_model}
    SUBAGENT_MODEL=${var.subagent_model}
    RUNTIME_ARTIFACT_BUCKET=${aws_s3_bucket.agent_workspace.id}
    RUNTIME_ARTIFACT_BUCKET_OWNER=${data.aws_caller_identity.current.account_id}
    ORCHESTRATOR_RUNTIME_NAME=data-mining
    ORCHESTRATOR_RUNTIME_S3_KEY=${aws_s3_object.data_mining_orchestrator_runtime.key}
    ORCHESTRATOR_RUNTIME_SHA256=${data.archive_file.data_mining_orchestrator_runtime.output_sha256}
    ENV

    systemctl start --no-block multi-agent-orchestrator.service
  EOT

  software_builder_orchestrator_bootstrap = <<-EOT
    ${local.orchestrator_environment_bootstrap}

    # Patch the AMI between jobs; package maintenance must not restart a live runner.
    install -d -m 0755 /etc/needrestart/conf.d
    cat > /etc/needrestart/conf.d/multi-agent.conf <<'CONF'
    $nrconf{override_rc}{qr(^multi-agent-orchestrator\.service$)} = 0;
    CONF
    cat > /etc/apt/apt.conf.d/99-multi-agent <<'CONF'
    APT::Periodic::Enable "0";
    Unattended-Upgrade::Automatic-Reboot "false";
    CONF
    systemctl mask --now apt-daily.timer apt-daily-upgrade.timer
    systemctl mask apt-daily.service apt-daily-upgrade.service
    # A deliberate service restart sends SIGTERM. Do not power off the VM while
    # its replacement runner resumes; normal completion/failure still shuts down.
    install -d -m 0755 /etc/systemd/system/multi-agent-orchestrator.service.d
    cat > /etc/systemd/system/multi-agent-orchestrator.service.d/recovery.conf <<'CONF'
    [Service]
    ExecStopPost=
    ExecStopPost=+/bin/sh -c 'if [ "$EXIT_CODE" = killed ] && [ "$EXIT_STATUS" = TERM ]; then exit 0; fi; /sbin/shutdown -h now'
    CONF
    systemctl daemon-reload
    # Let any update that raced cloud-init finish instead of killing dpkg.
    maintenance_deadline=$((SECONDS + 900))
    while systemctl is-active --quiet apt-daily.service apt-daily-upgrade.service; do
      if (( SECONDS >= maintenance_deadline )); then
        echo "Package maintenance did not finish before job startup" >&2
        shutdown -h now
        exit 1
      fi
      sleep 5
    done

    cat >> /etc/multi-agent/orchestrator.env <<ENV
    PROJECT_CREDENTIALS_BROKER_FUNCTION_NAME=${aws_lambda_function.project_credentials_broker.function_name}
    ORCHESTRATOR_MODEL=${var.software_builder_orchestrator_model}
    SUBAGENT_MODEL=${var.software_builder_subagent_model}
    GIT_AUTHOR_NAME=${jsonencode(var.software_builder_git_author_name)}
    GIT_AUTHOR_EMAIL=${jsonencode(var.software_builder_git_author_email)}
    VERCEL_PUBLISHER_FUNCTION_NAME=${aws_lambda_function.vercel_publisher.function_name}
    RUNTIME_ARTIFACT_BUCKET=${aws_s3_bucket.agent_workspace.id}
    RUNTIME_ARTIFACT_BUCKET_OWNER=${data.aws_caller_identity.current.account_id}
    ORCHESTRATOR_RUNTIME_NAME=software-builder
    ORCHESTRATOR_RUNTIME_S3_KEY=${aws_s3_object.software_builder_runtime.key}
    ORCHESTRATOR_RUNTIME_SHA256=${data.archive_file.software_builder_runtime.output_sha256}
    ENV

    systemctl start --no-block multi-agent-orchestrator.service
  EOT
}

resource "aws_launch_template" "orchestrator" {
  name_prefix            = "${var.project_name}-orchestrator-"
  description            = "On-demand orchestrator for multi-agent research runs."
  image_id               = local.orchestrator_ami_id
  instance_type          = var.orchestrator_instance_type
  update_default_version = true

  instance_initiated_shutdown_behavior = "terminate"

  iam_instance_profile {
    name = aws_iam_instance_profile.orchestrator.name
  }

  network_interfaces {
    associate_public_ip_address = true
    delete_on_termination       = true
    device_index                = 0
    security_groups             = [aws_security_group.instances.id]
    subnet_id                   = aws_subnet.public.id
  }

  metadata_options {
    http_endpoint               = "enabled"
    http_protocol_ipv6          = "disabled"
    http_put_response_hop_limit = 1
    http_tokens                 = "required"
    instance_metadata_tags      = "enabled"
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

  user_data = base64encode(local.orchestrator_bootstrap)

  tag_specifications {
    resource_type = "instance"

    tags = {
      Name = "${var.project_name}-orchestrator"
      Role = "orchestrator"
    }
  }

  tag_specifications {
    resource_type = "volume"

    tags = {
      Role = "orchestrator"
    }
  }
}

resource "aws_launch_template" "software_builder_orchestrator" {
  name_prefix            = "${var.project_name}-software-builder-orchestrator-"
  description            = "On-demand orchestrator for software-builder runs."
  image_id               = local.software_builder_orchestrator_ami_id
  instance_type          = var.orchestrator_instance_type
  update_default_version = true

  instance_initiated_shutdown_behavior = "terminate"

  iam_instance_profile {
    name = aws_iam_instance_profile.software_builder_orchestrator.name
  }

  network_interfaces {
    associate_public_ip_address = true
    delete_on_termination       = true
    device_index                = 0
    security_groups = [
      aws_security_group.instances.id,
      aws_security_group.software_builder_database_client.id,
    ]
    subnet_id = aws_subnet.public.id
  }

  metadata_options {
    http_endpoint               = "enabled"
    http_protocol_ipv6          = "disabled"
    http_put_response_hop_limit = 1
    http_tokens                 = "required"
    instance_metadata_tags      = "enabled"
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

  user_data = base64encode(local.software_builder_orchestrator_bootstrap)

  tag_specifications {
    resource_type = "instance"

    tags = {
      Name     = "${var.project_name}-software-builder-orchestrator"
      Role     = "orchestrator"
      Workload = "software_builder"
    }
  }

  tag_specifications {
    resource_type = "volume"

    tags = {
      Role     = "orchestrator"
      Workload = "software_builder"
    }
  }
}
