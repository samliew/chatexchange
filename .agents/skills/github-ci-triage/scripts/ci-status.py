#!/usr/bin/env python3
"""Poll GitHub Actions for a commit SHA and print failure snippets if any job fails.

Usage:
  GITHUB_TOKEN=... python3 .agents/skills/github-ci-triage/scripts/ci-status.py samliew/chatexchange <sha> [--wait]
"""
import http.client
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request

UA = "Mozilla/5.0 (compatible; Google-Agent; +https://developers.google.com/crawling/docs/crawlers-fetchers/google-agent)"
KEYWORDS = (
    "FAIL ",
    "AssertionError",
    "coverage threshold",
    "error TS",
    "##[error]",
    "✖",
    "Process completed with exit code",
)


def api(repo, path, token):
    url = f"https://api.github.com/repos/{repo}/{path}"
    for attempt in range(4):
        try:
            req = urllib.request.Request(
                url,
                headers={
                    "Authorization": f"Bearer {token}",
                    "Accept": "application/vnd.github+json",
                    "User-Agent": UA,
                    "Connection": "close",
                },
            )
            with urllib.request.urlopen(req, timeout=30) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except (http.client.IncompleteRead, urllib.error.URLError, TimeoutError):
            if attempt == 3:
                raise
            time.sleep(2)


def fetch_log_snippet(repo, job_id, token):
    url = f"https://api.github.com/repos/{repo}/actions/jobs/{job_id}/logs"
    proc = subprocess.run(
        [
            "curl",
            "-sS",
            "-L",
            "--retry",
            "3",
            "--retry-delay",
            "2",
            "-A",
            UA,
            "-H",
            "Accept: application/vnd.github+json",
            "-H",
            f"Authorization: Bearer {token}",
            url,
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    if proc.returncode != 0:
        return [f"  (failed to download log: curl exit {proc.returncode})"]
    lines = proc.stdout.splitlines()
    hits = []
    for i, line in enumerate(lines):
        if any(k in line for k in KEYWORDS):
            start, end = max(0, i - 1), min(len(lines), i + 10)
            hits.extend(f"  L{j + 1}: {lines[j]}" for j in range(start, end))
            if len(hits) >= 40:
                break
    return hits or ["  (no matching error lines found)"]


def main():
    if len(sys.argv) < 3:
        print(
            "Usage: ci-status.py <owner/repo> <commit_sha> [--wait]",
            file=sys.stderr,
        )
        sys.exit(2)
    token = os.environ.get("GITHUB_TOKEN", "")
    if not token:
        print("GITHUB_TOKEN environment variable is required.", file=sys.stderr)
        sys.exit(2)
    repo, sha = sys.argv[1], sys.argv[2]
    wait = "--wait" in sys.argv[3:]

    attempts = 36 if wait else 1
    for _ in range(attempts):
        runs = api(repo, "actions/runs?per_page=10", token).get("workflow_runs", [])
        matches = [r for r in runs if r.get("head_sha", "").startswith(sha)]
        if matches and (all(r["status"] == "completed" for r in matches) or not wait):
            any_failed = False
            for match in matches:
                run_id = match["id"]
                print(
                    f"RUN {run_id} ({match['name']}) | {match['status']} | {match.get('conclusion')} | {match['html_url']}"
                )
                jobs = api(repo, f"actions/runs/{run_id}/jobs", token).get("jobs", [])
                for j in jobs:
                    print(
                        f"  JOB {j['id']} | {j['name']} | {j['status']} | {j.get('conclusion')}"
                    )
                    if j.get("conclusion") == "failure":
                        any_failed = True
                        print(f"--- Failure snippet: {j['name']} ({j['id']}) ---")
                        for line in fetch_log_snippet(repo, j["id"], token):
                            print(line)
            sys.exit(1 if any_failed else 0)
        if wait:
            time.sleep(10)
    print(f"No completed run found for {sha}", file=sys.stderr)
    sys.exit(1)


if __name__ == "__main__":
    main()
