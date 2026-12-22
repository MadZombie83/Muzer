# Security assessment — Muzer 2.0.0

- **Version:** 2.0.0
- **Commit tested:** `13970ecb8436c7638f34c542785279482e22a884` (default branch `main`, 2026-12-20)
- **Assessment date:** 2026-12-21
- **Assessment ID:** SEC-ASSESS-MUZ-2026-12-21-1
- **Data handled:** local music file paths and tags, SQLite catalog, history and receipts, backups, optional lookup text sent to Apple iTunes/Deezer
- **Important:** Automated scanning is **not** an independent third-party security certification. This report records automated tool results, triage and known gaps only.

## 1. Summary

| Item | Result |
| --- | --- |
| Release gate (`node scripts/security/release-gate.mjs`) | **PASS** (no open critical/high/medium findings) |
| Tool runs | Gitleaks pass, Semgrep pass (no ERROR-level), OSV-Scanner pass, Trivy pass, fuzz pass |
| Findings (register) | Critical 0, High 0, Medium 0, Low 0 open, Fixed 1, False positive 1 |
| Not executed | OWASP ZAP baseline (no Docker locally; CI job added), CI workflows (not pushed), full unit/browser suite in this setup |

## 2. Tool results

All tools were installed from `docs/security/tool-versions.lock` with checksum verification. Reports were redacted.

| Tool | Version | Command | Result | Notes |
| --- | --- | --- | --- | --- |
| Gitleaks | 8.30.1 | `bash scripts/security/run-gitleaks.sh` | PASS | 0 findings in full history and working tree |
| Semgrep CE | 1.190.0 | `bash scripts/security/run-semgrep.sh` | PASS (0 ERROR) | Initially 3 warnings: 2 mutable action tags in `ci.yml` (SEC-MUZ-001, fixed) and 1 cover-route response write (SEC-MUZ-002, false positive). After the fix and re-run: 1 warning, both triaged |
| OSV-Scanner | 2.8.0 | `bash scripts/security/run-osv.sh` | PASS | 0 known vulnerabilities in `package-lock.json` |
| Trivy | 0.77.0 | `bash scripts/security/run-trivy.sh` | PASS | Filesystem/config scan: 0 HIGH/CRITICAL, 0 other misconfigurations; no container image |
| fast-check fuzz | 5.0.1 | `npm run fuzz` (`tests/fuzz/safety.fuzz.test.mjs`) | PASS | 4 properties, 300 runs each: resolved children stay inside the parent; `..` siblings are outside; names starting with `..` stay inside; mutual containment implies `samePath` |
| OWASP ZAP baseline | 2.17.1 image `sha256:d0fa...` | `run-zap-baseline.sh` / CI job | **NOT RUN** | No Docker engine in the audit environment. CI job added: `npm ci && npm run build`, `PORT=3100 node server/index.mjs`, scan `http://127.0.0.1:3100/` with synthetic/demo state |
| Trivy image | 0.77.0 | `run-trivy.sh --image` | NOT APPLICABLE | No Dockerfile/compose/OCI image |
| AFL++ | — | — | NOT APPLICABLE | No C/C++ code (JavaScript/TypeScript, NSIS) |

## 3. Changes made in this setup

- Added `.github/workflows/security.yml` (Gitleaks, Semgrep, OSV-Scanner, Trivy, loopback ZAP baseline job, release gate job). Existing `ci.yml` test jobs remain the test-suite required check.
- Pinned the two mutable action references in `.github/workflows/ci.yml` to full SHAs (SEC-MUZ-001, fixed).
- Added `.github/dependabot.yml` for npm and GitHub Actions, with cooldown.
- Added `.gitleaks.toml`, `.githooks/pre-commit`, `scripts/security/`, `docs/security/tool-versions.lock`, `.gitignore` entries and the local toolkit.
- Added fuzz target `tests/fuzz/safety.fuzz.test.mjs` and the `fuzz` npm script with exact `fast-check@5.0.1`.
- Rewrote `SECURITY.md` to add response-time goal, scope, safe harbor and the certification note.

## 4. Findings and triage

Full fields are in `docs/security/findings-register.md`.

- **SEC-MUZ-001 (low, fixed):** `actions/checkout@v4` and `actions/setup-node@v4` in `ci.yml` were mutable tags. Pinned to `11d5960a326750d5838078e36cf38b85af677262` (v4.4.0) and `49933ea5288caeca8642d1e84afbd3f7d6820020` (v4.4.0). Semgrep CE re-run on 2026-12-21 no longer reports the rule. **Cross-agent review 2026-12-22: PASS** (both pins are valid full SHAs for the v4.4.0 tags). Note: they differ from the canonical pins in `docs/security/tool-versions.lock`; align later or let Dependabot update them.
- **SEC-MUZ-002 (false positive):** `server/index.mjs:610` sends a cached cover image Buffer after validating the key with `/^c[a-f0-9]{16}$/` and setting the stored image content type. Not HTML from request input.

## 5. Exclusions, tool failures and untested areas

- **Tool failures:** none during the local run.
- **Excluded from Semgrep:** `node_modules`, `.git`, `.security-tools`, `security-reports`, `docs/security`, `dist`, `build`, `release`, `.gradle`, files over 2 MB.
- **Semgrep rules:** community registry rulesets fetched at run time (engine pinned, rule content not content-pinned).
- **Untested:** OWASP ZAP baseline (no Docker here); CI workflows; the full smoke/regression/studio/Playwright suite in this setup; packaged Linux/Windows executables and installers; real audio files (fuzz inputs are synthetic paths/strings only).
- **Existing protections reused:** `npm run licenses:check`, strong file-protection tests, demo-library smoke/regression checks. No tool duplicated them.

## 6. Regression and verification

- Fuzz target: PASS (4/4 properties, 300 runs each).
- Existing test suite (`ci.yml`: build, smoke, regression, native catalog, studio, Playwright) is unchanged; it was not re-run in this setup because no application code changed.
- Local pipeline: `bash scripts/security/run-all.sh` → PASS (exit 0).
- Release gate: PASS.
