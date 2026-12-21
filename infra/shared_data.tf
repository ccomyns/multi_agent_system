resource "random_password" "shared_data" {
  for_each = toset(["import", "search"])
  length   = 40
  special  = false
}

resource "aws_security_group" "shared_data" {
  name_prefix = "${var.project_name}-shared-data-"
  vpc_id      = aws_vpc.main.id
}

resource "aws_vpc_security_group_ingress_rule" "company_client" {
  security_group_id = aws_security_group.shared_data.id
  # Public PostgreSQL access for clients with changing IPv4 addresses.
  cidr_ipv4   = "0.0.0.0/0"
  from_port   = 5432
  to_port     = 5432
  ip_protocol = "tcp"
}

resource "aws_db_instance" "shared_data" {
  identifier                 = "${var.project_name}-shared-data"
  engine                     = "postgres"
  engine_version             = "18"
  instance_class             = "db.t4g.micro"
  allocated_storage          = 20
  storage_type               = "gp3"
  storage_encrypted          = true
  multi_az                   = false
  db_name                    = "shared_data"
  username                   = "sharedadmin"
  password                   = random_password.shared_data["import"].result
  db_subnet_group_name       = aws_db_subnet_group.postgresql.name
  vpc_security_group_ids     = [aws_security_group.shared_data.id]
  publicly_accessible        = true
  backup_retention_period    = 7
  deletion_protection        = true
  delete_automated_backups   = false
  skip_final_snapshot        = false
  final_snapshot_identifier  = "${var.project_name}-shared-data-final-${random_id.suffix.hex}"
  auto_minor_version_upgrade = true
}

output "shared_data_host" {
  value = aws_db_instance.shared_data.address
}

# Original research files associated with the shared PostgreSQL datasets.
resource "aws_s3_bucket" "shared_data" {
  bucket        = "${var.project_name}-shared-data-${data.aws_caller_identity.current.account_id}-${random_id.suffix.hex}"
  force_destroy = false
}

resource "aws_s3_bucket_public_access_block" "shared_data" {
  bucket                  = aws_s3_bucket.shared_data.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "shared_data" {
  bucket = aws_s3_bucket.shared_data.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_versioning" "shared_data" {
  bucket = aws_s3_bucket.shared_data.id

  versioning_configuration {
    status = "Enabled"
  }
}

output "shared_data_bucket" {
  value = aws_s3_bucket.shared_data.id
}
