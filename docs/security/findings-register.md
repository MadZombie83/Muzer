# Security findings register — Muzer 2.0.0

Generated: 2026-12-22. Source of truth: `docs/security/findings-register.json` in the shared
`chezburber-security` repository (rendered per repository by `scripts/security/render-registers.mjs`).

Open + closed findings: 2 (2 low).

Rules: reports contain only code locations and synthetic data. Credentials, tokens, personal
data and household data are redacted. A false positive needs evidence. A legitimate finding is
never suppressed to pass a check; fix it, or record an approved risk assessment under
`docs/security/risk-assessments/` for a release-gate exception.

| ID | Severity | Tool | Location | Title | Status | Remediation | Verification result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| SEC-MUZ-001 | low | Semgrep CE 1.190.0 | .github/workflows/ci.yml:16,19 | GitHub Actions used mutable tags in .github/workflows/ci.yml | fixed | Pin actions/checkout and actions/setup-node to full commit SHAs. | Fixed 2026-12-21: checkout pinned to 11d5960a326750d5838078e36cf38b85af677262 (v4.4.0) and setup-node to 49933ea5288caeca8642d1e84afbd3f7d6820020 (v4.4.0); Semgrep CE 1.190.0 re-run no longer reports the rule. Cross-agent review 2026-12-22: PASS. Both pins are valid full SHAs for the real v4.4.0 tags. Non-blocking note: they differ from the canonical pins in docs/security/tool-versions.lock (checkout 3d3c42e v7.0.1, setup-node 8fccf151 v7.2.0); align later or let Dependabot update them. |
| SEC-MUZ-002 | low | Semgrep CE 1.190.0 | server/index.mjs:610 | Direct response write flagged on cached cover image route | false-positive | None; keep the strict cover-key validation and image content type.<br>Evidence: server/index.mjs lines 604-610: key regex /^c[a-f0-9]{16}$/, cover lookup in scan.covers, res.send(Buffer.from(cover.data)). | No code change. Evidence: the route validates req.params.key with /^c[a-f0-9]{16}$/, reads cover bytes from the local scan cache, sets the stored image Content-Type and sends a Buffer; no HTML from request input is written. |

Automated scanning and this register are not an independent third-party security certification.
