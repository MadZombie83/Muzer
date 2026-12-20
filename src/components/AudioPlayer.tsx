import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Pause, Play } from 'lucide-react';
import { formatDuration } from '../lib/metadata';

interface AudioPlayerProps {
  src: string;
  label?: string;
}

export default function AudioPlayer({ src, label }: AudioPlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(0);
  const [error, setError] = useState(false);
  const [waiting, setWaiting] = useState(false);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.pause();
    audio.load();
    setPlaying(false);
    setCurrent(0);
    setDuration(0);
    setError(false);
    setWaiting(false);
  }, [src]);

  const toggle = async () => {
    const audio = audioRef.current;
    if (!audio || error) return;
    if (playing) {
      audio.pause();
      return;
    }
    try {
      setWaiting(true);
      await audio.play();
    } catch {
      setError(true);
      setPlaying(false);
    } finally {
      setWaiting(false);
    }
  };

  const seek = (value: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.currentTime = value;
    setCurrent(value);
  };

  const progress = duration > 0 ? Math.min(100, (current / duration) * 100) : 0;

  return (
    <div className={`player ${playing ? 'is-playing' : ''} ${error ? 'has-error' : ''}`}>
      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        onLoadedMetadata={(event) => {
          const d = event.currentTarget.duration;
          setDuration(Number.isFinite(d) ? d : 0);
        }}
        onDurationChange={(event) => {
          const d = event.currentTarget.duration;
          if (Number.isFinite(d)) setDuration(d);
        }}
        onTimeUpdate={(event) => setCurrent(event.currentTarget.currentTime)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setCurrent(0);
          if (audioRef.current) audioRef.current.currentTime = 0;
        }}
        onWaiting={() => setWaiting(true)}
        onCanPlay={() => setWaiting(false)}
        onError={() => {
          setError(true);
          setPlaying(false);
          setWaiting(false);
        }}
      />
      <button
        type="button"
        className="player__button"
        onClick={toggle}
        aria-label={playing ? `Pause preview${label ? ` of ${label}` : ''}` : `Play preview${label ? ` of ${label}` : ''}`}
        disabled={error}
      >
        {playing && waiting ? <span className="player__spinner" aria-hidden="true" /> : playing ? <Pause size={17} fill="currentColor" /> : <Play size={17} fill="currentColor" />}
      </button>
      <div className="player__body">
        {error ? (
          <div className="player__error">Preview is not available for this file in your browser.</div>
        ) : (
          <>
            <input
              className="player__range"
              type="range"
              min={0}
              max={duration || 0}
              step={0.1}
              value={Math.min(current, duration || 0)}
              onChange={(event) => seek(Number(event.target.value))}
              aria-label="Preview position"
              style={{ '--progress': `${progress}%` } as CSSProperties}
            />
            <div className="player__times">
              <span>{formatDuration(current)}</span>
              <span>{duration ? formatDuration(duration) : 'Preview'}</span>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
