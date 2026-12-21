resource "aws_iam_user_policy" "admin_publications" {
  name = "ReadConferencePublications"
  user = aws_iam_user.admin_server.name
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = "s3:GetObject"
      Resource = "${aws_s3_bucket.shared_data.arn}/ai_conferences/*/*.pdf"
    }]
  })
}
