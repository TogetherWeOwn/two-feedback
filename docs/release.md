# Release TWO Feedback

## Before enabling tag releases

A tag supplies its own workflow and gate. The environment's tag pattern alone cannot prove
who approved that code. Keep tags out of production until an administrator verifies the
effective tag rules (including bypasses) and production approval controls. Limit creation
of `production-*` tags to trusted release automation or operators, prevent moving or reusing
them, and check existing matching tags. Require independent verification of the exact reviewed
main SHA and workflow before granting production access. For example, a required environment
reviewer with self-approval disabled can check the pending run against the approved SHA and
successful main push Check. Reject a mismatch. Keep deployment credentials only in production
and drain jobs that already received access before changing the environment policy.

## Check queued announcements before upgrading

The sender now processes pending announcements older than a day. Before the first
upgrade, pause email and reconcile pending rows (`sent_at IS NULL AND error IS NULL`)
against provider records. Older versions could send mail without recording success.
Keep email paused if an old attempt is uncertain.

A row marked `Delivery unconfirmed <id>` may still be sending. After the worker
has stopped, check provider records before resolving it. Record confirmed acceptance
as sent. Only clear the marker for retry if you can prove no message was accepted.
Leave unknown outcomes alone to avoid duplicate mail.

## Publish

Keep main still through verification. Confirm the production environment allows only tags matching
`production-*`, no branch. Check that no earlier job is still publishing. Record the current 100%
Worker version with `pnpm wrangler deployments list`. Review pending D1 migrations, record a
pre-release Time Travel bookmark with `pnpm wrangler d1 time-travel info two-feedback`, and
prepare a compatible data recovery plan before applying a migration.

After approval and a successful main push Check, run from a clean clone with origin on TogetherWeOwn.

```sh
set -eu
git fetch origin main
sha=$(git rev-parse FETCH_HEAD)
tag="production-$(date -u +%Y%m%dT%H%M%SZ)-$sha"
git tag "$tag" "$sha"
git push origin "refs/tags/$tag"
gh workflow run deploy-production.yml --ref "$tag"
```

Creating the tag alone does nothing. Dispatch once. Verify the run SHA and both gate steps,
migration, deploy, catalog secret update and smoke checks. Confirm the new version serves 100%,
https://feedback.two.gg/ shows TWO Feedback, and signed-out https://feedback-admin.two.gg/
redirects to Cloudflare Access (302). Stop on failure and check which writes completed before retrying.

## Undo

Stop further releases. If the schema remains compatible, run
`pnpm wrangler rollback <recorded-version-id>` from an authorized checkout. Repeat the traffic
and site checks and verify the catalog binding. Revert the bad change through review before
tagging a new green main.

A Worker rollback leaves D1 unchanged. If old code cannot use the new schema, pause writes
and apply the reviewed forward repair or reverse migration first. If data recovery is necessary,
preserve newer writes and obtain approval before restoring the recorded bookmark with D1 Time
Travel. Reconcile later writes, verify data and schema compatibility, then restore service.
