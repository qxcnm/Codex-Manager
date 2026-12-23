# Testing Entry

The localized testing guides live in the language folders:

- 简体中文: `docs/zh-CN/TESTING.md`
- English: `docs/en/TESTING.md`
- Русский: `docs/ru/Тестирование.md`
- 한국어: `docs/ko/테스트.md`

## Local Rust formatting check

The optional [pre-push hook](scripts/ci/pre-push) runs the same `cargo fmt --all -- --check` as CI on each outgoing branch tip. It leaves the index and working tree untouched. Install it in Bash or Git Bash for this clone if you use the default Git hooks directory and have no existing pre-push hook.

```bash
hook="$(git rev-parse --git-path hooks/pre-push)"
test ! -e "$hook" && (set -C && git show HEAD:scripts/ci/pre-push > "$hook") && chmod +x "$hook"
```
