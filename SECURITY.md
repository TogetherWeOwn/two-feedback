# Security Policy

## Supported versions

Only the latest release is supported. Fixes land in a new release; older
releases are not patched. If there is no release, include the exact affected
commit SHA in your private report.

## Reporting a vulnerability

Use [GitHub private vulnerability reporting](https://github.com/TogetherWeOwn/two-feedback/security/advisories/new)
for suspected vulnerabilities and accidental disclosure. Describe accidental exposure
without repeating the material so the credential owner can respond. We aim to
acknowledge reports within 3 working days.

Do not open a public issue for a vulnerability.

Do not post personal data, customer data, credentials, or redacted fragments in
public issues, comments, or pull requests. Check file paths, screenshots, and logs
before sharing them.

## Scope notes

Treat code that touches auth, sessions, secrets, permissions, payments or public
exposure as security-sensitive: it needs a careful review pass, honest test disclosure
in the PR, and no credential material in the diff, the title, the body or the
branch name.
