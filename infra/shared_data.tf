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
