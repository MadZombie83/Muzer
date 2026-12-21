# Security policy

Muzer is a local music library cleaner. It reads your music folders, keeps a
SQLite catalog and history on your computer, and writes verified clean copies,
conversions and recovery folders. Music file paths, catalog contents, history
and backups are private to the user.

## Report a vulnerability privately

Email **chezburbermerch@gmail.com** with the subject **Muzer security report**.
Do not open a public issue for a suspected vulnerability. Please do not post
exploit details, live credentials, private music folder paths, catalog or
history files, or backups.

If a credential was exposed, revoke or rotate it with the relevant service and
remove the public post. Deleting a post does not invalidate a credential or
erase copies that others may have made.

## What to include

- The affected version (`2.0.0` or a later release) or commit.
- The affected part: server API, web interface, Electron desktop app, single-file
  executable, installer, Undo/recovery flow, or audio processing.
- Safe steps to reproduce using **synthetic audio and fictional file names**.
- The impact you expect, and any proof-of-concept you can share safely.
- Your preferred contact name and whether you want credit.

Never send real music catalogs, personal file paths, passwords, signing keys or
full installation backups.

## Response time goal

Chezburber Studios is a small independent studio. We aim to:

- acknowledge a private report within **3 business days**;
- give an initial assessment (scope, severity, next step) within **10 business days**;
- tell you when a fix or mitigation is planned or released.

These goals are not guarantees. There is no paid bounty program.

## Scope

In scope: source in this repository, release executables, AppImage and
installers built from it, the local HTTP server, path and symlink protection,
catalog and backup handling, Undo/recovery verification, FFmpeg processing
parameters and the audio studio engine.

Out of scope: vulnerabilities in third-party dependencies (report them
upstream; tell us so we can update), attacks that need physical access to an
unlocked computer, denial of service on your own machine with your own library,
social engineering, and music metadata or third-party catalog service data.

## Safe harbor

We support good-faith security research. If you test only on your own test
machine with synthetic audio and fictional data, do not access other people's
computers or data, do not destroy or change data that is not yours, and give us
a reasonable time to fix the issue before public disclosure, Chezburber Studios
will not pursue legal action against you for that research. This safe harbor
does not protect actions that break the law, violate privacy or harm other
users.

## Automated scanning is not a security certification

This repository uses automated tools (Gitleaks, Semgrep Community Edition,
OSV-Scanner, Trivy, OWASP ZAP and fast-check fuzzing) in CI, in local scripts
and in a pre-commit hook. Automated scan results help find issues, but they are
**not** an independent third-party security audit, penetration test or
certification. A clean scan does not prove that the software is secure.

See [docs/security/assessment-2.0.0.md](docs/security/assessment-2.0.0.md) for
the current security assessment and [docs/security/findings-register.md](docs/security/findings-register.md)
for open findings. Run the local pipeline with `bash scripts/security/run-all.sh`.
