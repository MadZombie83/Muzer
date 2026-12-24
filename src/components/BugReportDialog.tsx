import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bug,
  Copy,
  Download,
  ExternalLink,
  Lock,
  X,
} from 'lucide-react';
import {
  buildIssueUrl,
  collectEnvironment,
  formatReport,
  getRecentErrors,
  MAX_NOTES_LENGTH,
  reportFileName,
} from '../lib/bug-report';

interface BugReportDialogProps {
  version: string;
  view: string;
  demo: boolean;
  serverPlatform?: string;
  /** Element that opened the dialog, captured before the app shell becomes inert. */
  returnFocusRef?: { current: HTMLElement | null };
  onClose: () => void;
}

async function copyText(text: string): Promise<void> {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Fall back to the selection-based copy for browsers and webviews without permission.
    }
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.top = '0';
  area.style.left = '-9999px';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.focus();
  area.select();
  let copied = false;
  try {
    copied = document.execCommand('copy');
  } finally {
    document.body.removeChild(area);
  }
  if (!copied) throw new Error('Copy failed');
}

function downloadText(text: string, filename: string): void {
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function BugReportDialog({ version, view, demo, serverPlatform, returnFocusRef, onClose }: BugReportDialogProps) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const [notes, setNotes] = useState('');
  const [status, setStatus] = useState('');
  const [environment] = useState(() => collectEnvironment());
  const [errors] = useState(() => getRecentErrors());
  const [now] = useState(() => new Date());

  const report = useMemo(
    () => formatReport({ version, view, demo, serverPlatform, notes, now, environment, errors }),
    [version, view, demo, serverPlatform, notes, now, environment, errors],
  );

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    const opener = returnFocusRef?.current ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== 'Tab') return;
      const root = dialogRef.current;
      if (!root) return;
      const focusable = Array.from(
        root.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => element.offsetParent !== null || element === document.activeElement);
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKeyDown);
      // The app shell is inert while the dialog is open. Restore focus on the
      // next turn so the opener is interactive again.
      window.setTimeout(() => {
        if (opener?.isConnected) opener.focus();
      }, 0);
    };
  }, [onClose, returnFocusRef]);

  const copyReport = async () => {
    try {
      await copyText(report);
      setStatus('Report copied to the clipboard. Paste it into a GitHub issue or email if you want to share it.');
    } catch {
      setStatus('Could not copy automatically. Select the text in the collected report box and copy it by hand.');
    }
  };

  const downloadReport = () => {
    try {
      const filename = reportFileName(version, now);
      downloadText(report, filename);
      setStatus(`Report downloaded as ${filename}.`);
    } catch {
      setStatus('Could not download the report. Select the text in the collected report box and copy it by hand.');
    }
  };

  const openGitHubIssue = () => {
    const url = buildIssueUrl(report, version);
    window.open(url, '_blank', 'noopener,noreferrer');
    setStatus('Opened a GitHub issue draft with this report. Review it on GitHub before you post.');
  };

  return (
    <div className="modal-layer bug-report-layer" role="presentation">
      <button type="button" className="modal-backdrop" onClick={onClose} aria-label="Close bug report" tabIndex={-1} />
      <div
        className="modal bug-report-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="bug-report-title"
        aria-describedby="bug-report-privacy"
        ref={dialogRef}
      >
        <header className="lookup-modal__header">
          <span className="lookup-modal__icon"><Bug size={23} aria-hidden="true" /></span>
          <div className="lookup-modal__heading">
            <span className="eyebrow">Bug report</span>
            <h2 id="bug-report-title">Report a bug</h2>
            <p>Muzer collected the details below from this app. Review them, add what happened, then copy, download or open a GitHub issue draft. Nothing is sent automatically.</p>
          </div>
          <button ref={closeRef} type="button" className="icon-button" onClick={onClose} aria-label="Close bug report">
            <X size={20} />
          </button>
        </header>

        <div className="bug-report__body">
          <p className="bug-report__privacy" id="bug-report-privacy">
            <Lock size={13} aria-hidden="true" />
            <span>
              Only app version, platform details, the current view and recent error messages are collected. Music folder paths, file names, track details, catalog or history data, and tokens are never included. Do not add passwords, tokens, personal data or library details. For security problems, read SECURITY.md or email chezburbermerch@gmail.com privately.
            </span>
          </p>

          <div className="bug-report__section">
            <label htmlFor="bug-report-preview" className="bug-report__label">Collected report (read-only)</label>
            <textarea
              id="bug-report-preview"
              className="bug-report__preview"
              value={report}
              readOnly
              rows={11}
              spellCheck={false}
              aria-describedby="bug-report-privacy"
            />
          </div>

          <div className="bug-report__section">
            <label htmlFor="bug-report-notes" className="bug-report__label">What happened? (optional)</label>
            <textarea
              id="bug-report-notes"
              className="bug-report__notes"
              value={notes}
              onChange={(event) => {
                setNotes(event.target.value);
                setStatus('');
              }}
              placeholder="Steps to reproduce, what you expected, and what happened instead."
              rows={4}
              maxLength={MAX_NOTES_LENGTH}
            />
          </div>

          <p className="bug-report__status" role="status" aria-live="polite">{status}</p>
        </div>

        <footer className="lookup-modal__footer bug-report__footer">
          <span className="lookup-modal__privacy">
            <Lock size={13} aria-hidden="true" />
            {environment.electron ? 'Desktop app' : 'Web app'} · Muzer {version}
          </span>
          <div className="bug-report__buttons">
            <button type="button" className="button button--secondary button--small" onClick={copyReport}>
              <Copy size={14} aria-hidden="true" /> Copy report
            </button>
            <button type="button" className="button button--secondary button--small" onClick={downloadReport}>
              <Download size={14} aria-hidden="true" /> Download report
            </button>
            <button type="button" className="button button--primary button--small" onClick={openGitHubIssue}>
              <ExternalLink size={14} aria-hidden="true" /> Open GitHub issue
            </button>
            <button type="button" className="button button--ghost button--small" onClick={onClose}>Close</button>
          </div>
        </footer>
      </div>
    </div>
  );
}
