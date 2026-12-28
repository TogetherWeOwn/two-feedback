#!/usr/bin/env bash
# Use the main push, never a similarly named check from a tag or pull request.
set -euo pipefail
api="repos/$GITHUB_REPOSITORY"
[[ $GITHUB_REF =~ ^refs/tags/production-[^/]+$ && $GITHUB_SHA =~ ^[0-9a-f]{40}$ ]]
run=$(gh api "$api/actions/workflows/ci.yml/runs?branch=main&event=push&head_sha=$GITHUB_SHA&per_page=1" |
  jq -er --arg sha "$GITHUB_SHA" '.workflow_runs[0] |
    select(.head_sha == $sha and .head_branch == "main" and .event == "push" and
      .path == ".github/workflows/ci.yml" and .status == "completed" and .conclusion == "success") |
    .id | numbers')
gh api "$api/actions/runs/$run/jobs?filter=latest" |
  jq -e --arg sha "$GITHUB_SHA" '.total_count == (.jobs | length) and
    ([.jobs[] | select(.name == "Check")] | length) == 1 and
    (.jobs[] | select(.name == "Check") | .head_sha == $sha and .name == "Check" and .status == "completed" and .conclusion == "success")'
# Read main last so time spent checking CI cannot hide a moved branch.
[[ $(gh api "$api/git/ref/heads/main" --jq .object.sha) == "$GITHUB_SHA" ]] || {
  echo "::error::Tag the current head of main after Check succeeds."
  exit 1
}
