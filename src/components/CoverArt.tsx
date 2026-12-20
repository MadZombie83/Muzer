import { useEffect, useState, type CSSProperties } from 'react';
import { Disc3 } from 'lucide-react';

interface CoverArtProps {
  src?: string | null;
  alt?: string;
  className?: string;
  seed?: string;
}

function toneFor(seed: string): number {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  return hash % 5;
}

export default function CoverArt({ src, alt = '', className = '', seed }: CoverArtProps) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) {
    const tone = toneFor(seed || alt || 'song');
    return (
      <div
        className={`cover cover--placeholder cover-tone-${tone} ${className}`}
        role="img"
        aria-label={alt ? `${alt} (no cover art)` : 'No cover art'}
        style={{ '--tone-seed': tone } as CSSProperties}
      >
        <Disc3 aria-hidden="true" />
      </div>
    );
  }

  return (
    <div className={`cover ${className}`}>
      <img src={src} alt={alt} loading="lazy" draggable={false} onError={() => setFailed(true)} />
    </div>
  );
}
