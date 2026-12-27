# FormFactor AWS Infrastructure Helper (eu-north-1)
# Provisions:
#   1. Encrypted, TLS-only, public-access-blocked Amazon S3 bucket for STEP/STL/3MF/GLB/PY files.
#   2. Amazon ECR repository + AWS Lambda Container Image ($0 idle cost) for cad-worker/.
#
# Run only after confirming AWS credentials (`aws sts get-caller-identity`) and Docker Desktop running.

param(
  [string]$Region = "eu-north-1",
  [string]$BucketName = "",
  [string]$EcrRepoName = "formfactor-cad-worker",
  [string]$LambdaFunctionName = "formfactor-cad-worker",
  [string]$AwsCli = "C:\Program Files\Amazon\AWSCLIV2\aws.exe"
)

$ErrorActionPreference = "Stop"

$AccountId = (& $AwsCli sts get-caller-identity --query Account --output text).Trim()
if (-not $BucketName) {
  $BucketName = "formfactor-cad-exports-$AccountId-$Region"
}

Write-Host "Account: $AccountId | Region: $Region | Bucket: $BucketName"

# 1. Create Private Encrypted S3 Bucket
Write-Host "`n[1/4] Creating S3 bucket $BucketName..."
& $AwsCli s3api create-bucket `
  --bucket $BucketName `
  --region $Region `
  --create-bucket-configuration LocationConstraint=$Region

& $AwsCli s3api put-public-access-block `
  --bucket $BucketName `
  --public-access-block-configuration "BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true"

& $AwsCli s3api put-bucket-encryption `
  --bucket $BucketName `
  --server-side-encryption-configuration '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}'

$TlsPolicy = @"
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "DenyInsecureTransport",
      "Effect": "Deny",
      "Principal": "*",
      "Action": "s3:*",
      "Resource": [
        "arn:aws:s3:::$BucketName",
        "arn:aws:s3:::$BucketName/*"
      ],
      "Condition": {
        "Bool": { "aws:SecureTransport": "false" }
      }
    }
  ]
}
"@
& $AwsCli s3api put-bucket-policy --bucket $BucketName --policy $TlsPolicy

# 2. Create ECR Repository & Push cad-worker Container Image
Write-Host "`n[2/4] Ensuring ECR repository $EcrRepoName..."
& $AwsCli ecr describe-repositories --repository-names $EcrRepoName --region $Region 2>$null
if ($LASTEXITCODE -ne 0) {
  & $AwsCli ecr create-repository --repository-name $EcrRepoName --region $Region --image-scanning-configuration scanOnPush=true
}

$EcrUri = "$AccountId.dkr.ecr.$Region.amazonaws.com/$EcrRepoName"
$LoginPassword = & $AwsCli ecr get-login-password --region $Region
$LoginPassword | docker login --username AWS --password-stdin "$AccountId.dkr.ecr.$Region.amazonaws.com"

Write-Host "`n[3/4] Building and pushing cad-worker/ Docker image..."
docker build --platform linux/amd64 -t "${EcrUri}:latest" ./cad-worker
docker push "${EcrUri}:latest"

# 3. Connect Amplify Gen 3 Integrations (once Amplify app exists in eu-north-1)
Write-Host "`n[4/4] Next steps once your Amplify Gen 3 app is created in ${Region}:"
Write-Host "  1. Create Lambda function '$LambdaFunctionName' from image '${EcrUri}:latest' (3008 MB RAM, 120s timeout, S3 PutObject on $BucketName)."
Write-Host "  2. Connect Amplify integrations:"
Write-Host "     aws amplifygen3 integration connect bedrock --name bedrock_ai -e preview --region $Region"
Write-Host "     aws amplifygen3 integration connect s3 --name cad_exports --id $BucketName -e preview --region $Region"
Write-Host "     aws amplifygen3 var set CAD_WORKER_LAMBDA_NAME $LambdaFunctionName -e preview --region $Region"
