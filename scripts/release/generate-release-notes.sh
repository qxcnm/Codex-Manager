#!/usr/bin/env bash
set -euo pipefail

TAG="${1:?release tag is required}"
REPO="${2:?GitHub repository is required}"
CHANGELOG="${3:-docs/zh-CN/CHANGELOG.md}"
VERSION="${TAG#v}"

awk -v tag="$TAG" -v version="$VERSION" -v repo="$REPO" '
  {
    sub(/\r$/, "")
    if (done) next
    marker = "## [" version "]"
    if (!found && ($0 == marker || index($0, marker " ") == 1)) {
      found = 1
      print "## CodexManager " tag "\n"
      next
    }
    if (!found) next
    if (/^## \[/) {
      previous = $0
      sub(/^## \[/, "", previous)
      sub(/\].*$/, "", previous)
      done = 1
      next
    }
    if (!content_started && $0 == "") next
    content_started = 1
    if ($0 == "### Added") $0 = "### 新增"
    else if ($0 == "### Changed") $0 = "### 改进"
    else if ($0 == "### Fixed") $0 = "### 修复"
    print
  }
  END {
    if (!found) {
      print "missing changelog entry for " tag > "/dev/stderr"
      exit 1
    }
    print "[对应源码](https://github.com/" repo "/archive/refs/tags/" tag ".zip) · [许可证](https://github.com/" repo "/blob/" tag "/LICENSE)\n"
    if (previous != "") {
      base = "v" previous
      # The original v0.7.7 tag predates the GitHub main history rewrite.
      # Its matching commit on main has the identical tree a7f63dc2.
      if (repo == "qxcnm/Codex-Manager" && base == "v0.7.7" && tag == "v0.8.0")
        base = "e9d8c7c6a96e283296714a713b5054c83d519aee"
      print "**完整变更**：[v" previous "..." tag "](https://github.com/" repo "/compare/" base "..." tag ")"
    }
  }
' "$CHANGELOG"
