import { CassetteTape, Disc, Disc3 } from 'lucide-react';
import type { MediaKind } from '../types';

interface MediaIconProps {
  kind: MediaKind;
  size?: number;
  strokeWidth?: number;
  'aria-hidden'?: boolean;
}

export default function MediaIcon({ kind, size = 19, strokeWidth, 'aria-hidden': ariaHidden }: MediaIconProps) {
  const common = { size, strokeWidth, 'aria-hidden': ariaHidden } as const;
  if (kind === 'cd') return <Disc {...common} />;
  if (kind === 'vinyl') return <Disc3 {...common} />;
  return <CassetteTape {...common} />;
}
