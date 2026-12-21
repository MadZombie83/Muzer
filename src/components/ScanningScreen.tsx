import { useEffect, useRef } from 'react';
import { ShieldCheck, X } from 'lucide-react';
import Logo from './Logo';
import type { ScanProgress } from '../types';
import { createScanAudio, stopAudioPlayback } from '../lib/scanAudio';
import './ScanningScreen.css';

interface ScanningScreenProps {
  rootLabel: string;
  demo: boolean;
  progress: ScanProgress | null;
  onCancel: () => void;
}

export default function ScanningScreen({ rootLabel, demo, progress, onCancel }: ScanningScreenProps) {
  const total = progress?.total || 0;
  const processed = progress?.processed || 0;
  const percent = total > 0 ? Math.min(100, Math.round((processed / total) * 100)) : 0;
  const currentFile = progress?.current ? progress.current.split('/').pop() || progress.current : '';
  const needleRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const audio = createScanAudio();
    if (!audio) return;
    void audio.play().catch(() => { /* A browser may block sound until the user interacts. */ });
    let frame = 0;
    const followSong = () => {
      const duration = Number.isFinite(audio.duration) ? audio.duration : 0;
      const played = duration > 0 ? Math.min(1, Math.max(0, audio.currentTime / duration)) : 0;
      if (needleRef.current) {
        needleRef.current.style.transform = `rotate(${Math.round(played * 22 * 10) / 10}deg)`;
      }
      frame = window.requestAnimationFrame(followSong);
    };
    followSong();
    return () => {
      window.cancelAnimationFrame(frame);
      stopAudioPlayback(audio);
    };
  }, []);

  return (
    <div className="scanning-screen">
      <header className="scanning-screen__header">
        <Logo size="lg" />
      </header>

      <main className="scanning-card">
        <div className="scanning-visual" aria-hidden="true">
          <div className="scanning-ring scanning-ring--outer" />
          <div className="scanning-ring scanning-ring--inner" />
          <div className="scanning-disc">
            <div className="scanning-disc__label"><LogoMarkMini /></div>
          </div>
          <div className="scanning-tonearm">
            <div ref={needleRef} className="scanning-needle" />
          </div>
        </div>

        <span className="kicker kicker--plain">{demo ? 'Demo library' : 'Reading your collection'}</span>
        <h1>{progress?.phase === 'Finding duplicate folders' ? 'Almost tidy…' : 'Looking through your music…'}</h1>
        <p className="scanning-card__root" title={rootLabel}>{rootLabel}</p>

        <div className="scanning-progress">
          <div className="progress-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-label="Scan progress">
            <div className={`progress-fill ${total === 0 ? 'is-indeterminate' : ''}`} style={{ width: total > 0 ? `${percent}%` : undefined }} />
          </div>
          <div className="scanning-progress__meta">
            <span>{progress?.phase || 'Starting scan'}</span>
            <span>{total > 0 ? `${processed} of ${total} files` : 'Looking for music files'}</span>
          </div>
          {currentFile && (
            <div className="scanning-progress__file" title={progress?.current}>
              {currentFile}
            </div>
          )}
        </div>

        <div className="scanning-points">
          <span><ShieldCheck size={16} aria-hidden="true" />Your files are only read, never changed.</span>
          <span>This usually takes a few seconds.</span>
        </div>

        <button type="button" className="button button--ghost scanning-cancel" onClick={onCancel}>
          <X size={16} aria-hidden="true" />
          Cancel
        </button>
      </main>
    </div>
  );
}

function LogoMarkMini() {
  return <img className="logo-mark" src="/muzer-icon.png" width="34" height="34" alt="" aria-hidden="true" draggable={false} />;
}
