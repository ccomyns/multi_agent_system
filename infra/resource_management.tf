# Read billing aggregates and storage inventory without access to object or database contents.
resource "aws_iam_user_policy" "resource_management" {
  name = "resource-management-read"
  user = aws_iam_user.admin_server.name
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = "ce:GetCostAndUsage"
        Resource = "*"
      },
      {
        Effect = "Allow"
        Action = [
          "cloudwatch:ListMetrics",
          "cloudwatch:GetMetricStatistics",
          "ec2:DescribeVolumes",
          "rds:DescribeDBInstances"
        ]
        Resource  = "*"
        Condition = { StringEquals = { "aws:RequestedRegion" = var.aws_region } }
      }
    ]
  })
}
