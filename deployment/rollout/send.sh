#!/usr/bin/env bash
# Run on GitHub's Ubuntu runner. Verify the pinned server key before sending anything.
set -euo pipefail
umask 077

case "$TARGET/$GITHUB_REF_NAME" in
  Development/develop)
    fingerprint=SHA256:jSJ4a4QEbA3vn5VeKQSSssomugUen5XLSYtcEgXuJlw
    manifest=docker-compose.yaml ;;
  Production/main)
    fingerprint=SHA256:Y3c7oNKXgYk4RXIETSviYANjXqkluGgb9mf6FEvD8Sk
    manifest=docker-compose.production.yaml ;;
  *) echo "Wrong branch for this environment" >&2; exit 1 ;;
esac

head_sha=$(gh api "repos/$GITHUB_REPOSITORY/commits/$GITHUB_REF_NAME" --jq .sha)
if [[ "$head_sha" != "$GITHUB_SHA" ]]; then
  echo "A newer commit superseded this run. Leaving the host unchanged."
  exit 0
fi

release="$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
[[ $release =~ ^[0-9]+-[0-9]+$ && $GITHUB_SHA =~ ^[a-f0-9]{40}$ && $DIGEST =~ ^sha256:[a-f0-9]{64}$ ]]
[[ $AWS_HOST =~ ^[a-zA-Z0-9][a-zA-Z0-9.-]*$ && $GITHUB_ACTOR =~ ^[a-zA-Z0-9_-]+(\[bot\])?$ ]]

credentials=$(mktemp -d)
trap 'rm -rf "$credentials"' EXIT
printf '%s\n' "$AWS_SSH_KEY" > "$credentials/key"
unset AWS_SSH_KEY
ssh-keyscan -T 10 -t ed25519 "$AWS_HOST" > "$credentials/known_hosts"
actual=$(ssh-keygen -E sha256 -lf "$credentials/known_hosts" | awk '{print $2}')
[[ "$actual" == "$fingerprint" ]] || { echo "Unexpected SSH host key" >&2; exit 1; }
ssh_args=(-o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=15
          -o UserKnownHostsFile="$credentials/known_hosts" -o GlobalKnownHostsFile=/dev/null
          -i "$credentials/key" "ubuntu@$AWS_HOST")

directory="chatwoot/releases/$release"
tar -czf - "$manifest" custom-brand deployment/rollout/release.py deployment/rollout/worker.rb |
  ssh "${ssh_args[@]}" "set -eu; umask 077; mkdir -p chatwoot/releases; mkdir $directory; tar -xzf - -C $directory"

# Keep running if the runner disconnects. Send the registry token only on stdin.
printf '%s\n' "$GHCR_DEPLOY_TOKEN" |
  ssh "${ssh_args[@]}" "
    umask 077
    cd $directory || exit 1
    result=0
    nohup python3 -u deployment/rollout/release.py '$TARGET' '$DIGEST' '$GITHUB_SHA' '$GITHUB_ACTOR' > rollout.log 2>&1 || result=\$?
    cat rollout.log
    exit \$result
  "
