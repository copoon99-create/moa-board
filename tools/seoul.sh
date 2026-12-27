#!/usr/bin/env bash
# Run in AWS CloudShell. AWS credentials and signing keys are not sent to GitHub.
set -euo pipefail
umask 077
stack=moa-seoul
region=ap-northeast-2
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cd "$work"
export AWS_PAGER=""
cf() { aws cloudformation --region "$region" "$@"; }
probe() {
  aws lambda invoke --region "$region" --function-name "$stack-collector" --cli-read-timeout 110 \
    --cli-binary-format raw-in-base64-out --payload "$1" result.json >/dev/null
  jq '{publicKey,counts,errors,ready,accepted,errorType}' result.json
  jq -e '.ready == true and (.counts|length)==8' result.json >/dev/null || {
    echo '모든 목록을 확인하지 못해 정기 수집을 시작하지 않습니다.' >&2
    exit 1
  }
}
case "${1:-test}" in
  test)
    if ! cf describe-stacks --stack-name "$stack" >/dev/null 2>check.log; then
      grep -q 'does not exist' check.log || { cat check.log >&2; exit 1; }
      curl -fsSL --max-time 30 https://raw.githubusercontent.com/copoon99-create/moa-board/5c2ae1a54350d383c4b9d3cf41d7278935f88489/tools/seoul.yaml -o seoul.yaml
      echo '176d6079cf77028fc9afa26c77b4e6fc8ac3bc40a230c9bdb8fa6a2e241dab75  seoul.yaml' | sha256sum -c -
      openssl genpkey -algorithm ED25519 -outform DER | openssl base64 -A | jq -Rs '[{ParameterKey:"SigningKey",ParameterValue:.}]' > parameters.json
      cf create-stack --stack-name "$stack" --template-body file://seoul.yaml --parameters file://parameters.json --capabilities CAPABILITY_IAM >/dev/null
      rm -f parameters.json
      cf wait stack-create-complete --stack-name "$stack"
    fi
    probe '{}'
    echo '테스트 성공. publicKey를 모아에 등록한 뒤 start를 실행하세요.'
    ;;
  start|stop)
    active=DISABLED
    if [ "$1" = start ]; then
      probe '{"publish":true}'
      jq -e '.accepted == 8' result.json >/dev/null
      active=ENABLED
    fi
    current=$(cf describe-stacks --stack-name "$stack" --query 'Stacks[0].Parameters[?ParameterKey==`Active`].ParameterValue | [0]' --output text)
    if [ "$current" != "$active" ]; then
      cf update-stack --stack-name "$stack" --use-previous-template --capabilities CAPABILITY_IAM --parameters ParameterKey=SigningKey,UsePreviousValue=true ParameterKey=Active,ParameterValue="$active" >/dev/null
      cf wait stack-update-complete --stack-name "$stack"
    fi
    echo "모아 서울 5분 수집: $active"
    ;;
  *) echo 'test | start | stop' >&2; exit 2 ;;
esac
