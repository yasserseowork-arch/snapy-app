import { useState } from 'react';
import { Film, Music2 } from 'lucide-react';
import type { MediaKind } from '../types/media';
import { formatDuration } from '../i18n/translations';

interface MediaThumbProps {
  src: string;
  alt: string;
  kind: MediaKind;
  durationSec?: number;
  aspect?: 'video' | 'square';
  className?: string;
}

export function MediaThumb({
  src,
  alt,
  kind,
  durationSec = 0,
  aspect = 'video',
  className = '',
}: MediaThumbProps) {
  const [failed, setFailed] = useState(false);

  const aspectClass = aspect === 'square' ? 'aspect-square' : 'aspect-video';

  return (
    <div
      className={`relative overflow-hidden bg-slate-200 dark:bg-[#1B1F27] ${aspectClass} ${className}`}
    >
      {!failed && src ? (
        <img
          src={src}
          alt={alt}
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-slate-800 via-slate-900 to-[#1E140E] text-slate-300">
          {kind === 'audio' ? <Music2 className="h-8 w-8 text-[#FF6B1A]" /> : <Film className="h-8 w-8 text-[#FF6B1A]" />}
        </div>
      )}

      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-black/75 via-black/30 to-transparent" />

      {durationSec > 0 && (
        <span className="pointer-events-none absolute bottom-2 end-2 rounded-md bg-black/75 px-1.5 py-0.5 font-mono text-[11px] font-medium text-white tabular-nums">
          {formatDuration(durationSec)}
        </span>
      )}
    </div>
  );
}
