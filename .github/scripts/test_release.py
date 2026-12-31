"""Run from the repository root with PyYAML, bash and jq."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

import yaml


class Workflow(yaml.BaseLoader):
    def construct_mapping(self, node, deep=False):
        result = super().construct_mapping(node, deep)
        if len(result) != len(node.value) or "<<" in result:
            raise ValueError("ambiguous workflow keys")
        return result


class Release(unittest.TestCase):
    def test_policy(self):
        directory = Path(".github/workflows")
        files = {f.name for f in directory.iterdir() if f.suffix.lower() in (".yaml", ".yml")}
        self.assertEqual(files, {"ci.yml", "deploy-production.yml", "review-holds.yml", "codex-agent.yml"})
        for name in files:
            doc = yaml.load((directory / name).read_text(), Loader=Workflow)
            if name == "review-holds.yml":
                self.assertEqual(set(doc["on"]), {"pull_request"})
                self.assertEqual(set(doc["on"]["pull_request"]), {"types"})
                self.assertEqual(set(doc["on"]["pull_request"]["types"]), {
                    "opened", "synchronize", "reopened", "labeled", "unlabeled",
                    "ready_for_review", "converted_to_draft", "edited",
                })
                self.assertEqual(doc["permissions"], {"issues": "read", "pull-requests": "read"})
                self.assertEqual(set(doc["jobs"]), {"holds"})
                holds = doc["jobs"]["holds"]
                self.assertEqual(holds["name"], "Review hold history")
                self.assertFalse({"permissions", "environment", "uses", "if"} & holds.keys())
                self.assertNotIn("continue-on-error", holds)
                self.assertEqual(len(holds["steps"]), 1)
                step = holds["steps"][0]
                self.assertFalse({"if", "continue-on-error", "uses"} & step.keys())
                self.assertIn("python3 -IS", step["run"])
                continue
            if name == "codex-agent.yml":
                self.assertEqual(set(doc["on"]), {"workflow_dispatch"})
                self.assertEqual(doc["permissions"], {"contents": "read"})
                self.assertEqual(set(doc["jobs"]), {"codex"})
                job = doc["jobs"]["codex"]
                self.assertEqual(job["environment"], "codex-live")
                self.assertFalse({"permissions", "uses"} & job.keys())
                self.assertEqual(job["if"].strip(), (
                    "github.repository == inputs.repo && "
                    "github.repository_id == vars.GH_OFFLOAD_CODEX_REPO_ID && "
                    "github.ref == format('refs/heads/{0}', github.event.repository.default_branch) && "
                    "github.event.repository.private == false"
                ))
                continue
            if name == "ci.yml":
                self.assertEqual(doc["on"], {"pull_request": "", "push": {"branches": ["main"]}})
                self.assertEqual(set(doc["jobs"]), {"check"})
                check = doc["jobs"]["check"]
                self.assertNotIn("environment", check)
                self.assertNotIn("uses", check)
                self.assertEqual(check["name"], "Check")
                continue
            self.assertEqual(doc["on"], {"workflow_dispatch": ""})
            self.assertEqual(set(doc["jobs"]), {"deploy"})
            job = doc["jobs"]["deploy"]
            self.assertEqual(job["environment"], "production")
            self.assertEqual(job["if"], "github.repository == 'TogetherWeOwn/two-feedback' && "
                             "startsWith(github.ref, 'refs/tags/production-')")
            self.assertNotIn("uses", job)

    def test_release_steps(self):
        path = Path(".github/workflows/deploy-production.yml")
        job = yaml.load(path.read_text(), Loader=Workflow)["jobs"]["deploy"]
        steps = job["steps"]
        for i in (1, 4):
            self.assertEqual(steps[i]["run"], "bash .github/scripts/release-gate.sh")
            self.assertNotIn("if", steps[i])
            self.assertNotIn("continue-on-error", steps[i])
        self.assertTrue(steps[5]["run"].endswith("d1 migrations apply two-feedback --remote"))
        self.assertEqual(steps[6]["run"], "pnpm wrangler deploy")
        self.assertIn("secret put PRINTIFY_CATALOG_TOKEN", steps[7]["run"])
        cloudflare = {
            "CLOUDFLARE_ACCOUNT_ID": "${{ vars.CLOUDFLARE_ACCOUNT_ID }}",
            "CLOUDFLARE_API_TOKEN": "${{ secrets.CLOUDFLARE_API_TOKEN }}",
        }
        self.assertEqual(steps[5]["env"], cloudflare)
        self.assertEqual(steps[6]["env"], cloudflare)
        self.assertEqual(steps[7]["env"], cloudflare | {
            "PRINTIFY_CATALOG_TOKEN": "${{ secrets.PRINTIFY_CATALOG_TOKEN }}",
        })
        smoke = steps[8]
        self.assertNotIn("if", smoke)
        self.assertNotIn("continue-on-error", smoke)
        self.assertIn("curl --fail", smoke["run"])
        self.assertIn("https://feedback.two.gg/", smoke["run"])
        self.assertIn("https://feedback-admin.two.gg/", smoke["run"])
        login = "https://green-cake-2f02.cloudflareaccess.com/cdn-cgi/access/login/feedback-admin.two.gg"
        for response, ok in [("302 " + login + "?state=test", True), ("302 " + login, True),
                             ("301 " + login, False), ("302 https://other.example/", False),
                             ("302 " + login + ".invalid", False), ("200 ", False)]:
            with self.subTest(response=response):
                script = 'curl() { printf "%s" "$RESPONSE"; }\n' + smoke["run"]
                result = subprocess.run(["bash", "-ec", script], env={"RESPONSE": response},
                                        capture_output=True)
                self.assertEqual(result.returncode == 0, ok)

    def test_gate(self):
        sha = "a" * 40
        green = dict(head_sha=sha, status="completed", conclusion="success")
        run = dict(green, id=1, head_branch="main", event="push", path=".github/workflows/ci.yml")
        check = dict(green, name="Check")
        with tempfile.TemporaryDirectory() as tmp:
            gh = Path(tmp) / "gh"
            gh.write_text(r"""#!/bin/bash
case "$2" in
  */ci.yml/runs\?*) echo "$RUN" ;;
  */runs/1/jobs\?*) echo "$JOBS" ;;
  */git/ref/heads/main) echo "$MAIN" ;;
  *) exit 2 ;;
esac
""")
            gh.chmod(0o700)
            env = dict(PATH=tmp + ":" + os.environ["PATH"], MAIN=sha, GITHUB_SHA=sha,
                       GITHUB_REPOSITORY="TogetherWeOwn/two-feedback", GITHUB_REF="refs/tags/production-1",
                       RUN=json.dumps(dict(workflow_runs=[run])),
                       JOBS=json.dumps(dict(total_count=1, jobs=[check])))
            for changes in [{}, dict(MAIN="b" * 40), dict(GITHUB_REF="refs/heads/production-1"),
                            dict(GITHUB_REF="refs/tags/other"), dict(RUN="{}"), dict(JOBS="{}"),
                            dict(RUN=json.dumps(dict(workflow_runs=[dict(run, event="pull_request")]))),
                            dict(JOBS=json.dumps(dict(total_count=1, jobs=[dict(check, conclusion="failure")]))),
                            dict(JOBS=json.dumps(dict(total_count=1, jobs=[dict(check, name="Other")])))]:
                with self.subTest(changes=changes):
                    result = subprocess.run(["bash", ".github/scripts/release-gate.sh"],
                                            env=env | changes, capture_output=True)
                    self.assertEqual(result.returncode == 0, not changes, result.stderr)


if __name__ == "__main__":
    unittest.main()
