"""Compare the reviewed Codex tag to GitHub stable without running upstream code."""
import json
import os
import re
import subprocess
from pathlib import Path

BASE_TAG = "rust-v0.180.0"
BASE_SHA = "cc8ab2ea5654c15673ca3095fee461c88429a0c3"
WATCH = (
    "codex-api/src/common.rs",
    "codex-api/src/endpoint/responses.rs",
    "codex-api/src/endpoint/responses_websocket.rs",
    "codex-api/src/endpoint/usage.rs",
    "codex-api/src/error.rs",
    "codex-api/src/sse/responses.rs",
    "core/src/client.rs",
    "http-client/src/chatgpt_routing_affinity.rs",
    "backend-client/src/client.rs",
    "model-provider-info/src/lib.rs",
    "model-provider/src/usage_endpoint.rs",
    "protocol/src/openai_models.rs",
)


def api(path):
    data = subprocess.check_output(
        ["gh", "api", "repos/openai/codex/" + path], timeout=90
    )
    return json.loads(data)


def tree(sha):
    data = api(f"git/trees/{sha}?recursive=1")
    if data["truncated"]:
        raise RuntimeError("Incomplete tree. Review the codex-rs subtree manually.")
    return {entry["path"]: entry["sha"] for entry in data["tree"]}


def report(tag, sha, npm, baseline, current):
    lines = [
        "## Codex stable compatibility review",
        f"Reviewed `{BASE_TAG}` at `{BASE_SHA}`",
        f"GitHub stable `{tag}` at `{sha}`, npm latest `{npm}`",
        f"[Compare source](https://github.com/openai/codex/compare/{BASE_SHA}...{sha})",
    ]
    changes = []
    for file in WATCH:
        path = "codex-rs/" + file
        if path not in baseline:
            raise RuntimeError("Missing reviewed path " + path)
        if current.get(path) != baseline[path]:
            state = "changed" if path in current else "removed or renamed"
            changes.append(f"- `{path}` {state}")
    pending = tag != BASE_TAG or sha != BASE_SHA or tag != "rust-v" + npm or bool(changes)
    lines.extend(changes or ["No changes in monitored files."])
    if pending:
        lines.append("Manual review required. Run gateway and UI regressions before updating the baseline.")
    return "\n\n".join(lines) + "\n", pending


def main():
    release = api("releases/latest")
    tag = release["tag_name"]
    if release["draft"] or release["prerelease"] or not re.fullmatch(r"rust-v\d+\.\d+\.\d+", tag):
        raise RuntimeError("Expected a stable Codex Rust release")
    sha = api("commits/" + tag)["sha"]
    npm = subprocess.check_output(
        ["curl", "-fsSL", "--max-time", "30", "--retry", "2",
         "https://registry.npmjs.org/@openai%2fcodex/latest"], timeout=100
    )
    version = json.loads(npm)["version"]
    if not re.fullmatch("[0-9a-f]{40}", sha) or not re.fullmatch(r"\d+\.\d+\.\d+", version):
        raise RuntimeError("Invalid upstream version or revision")
    baseline = tree(BASE_SHA)
    current = baseline if sha == BASE_SHA else tree(sha)
    summary, pending = report(tag, sha, version, baseline, current)
    print(summary)
    if path := os.environ.get("GITHUB_STEP_SUMMARY"):
        with Path(path).open("a", encoding="utf-8") as output:
            output.write(summary)
    if pending:
        print("::warning title=Codex stable changed::Review the comparison and rerun compatibility tests.")


if __name__ == "__main__":
    main()
