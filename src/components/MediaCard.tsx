import { ArrowDownToLine, Play } from 'lucide-react';
import type { AppLanguage, MediaItem } from '../types/media';
import { copy } from '../i18n/translations';
import { MediaThumb } from './MediaThumb';

interface MediaCardProps {
  item: MediaItem;
  lang: AppLanguage;
  onPlay: (item: MediaItem) => void;
  onDownload: (item: MediaItem) => void;
}

export function MediaCard({ item, lang, onPlay, onDownload }: MediaCardProps) {
  const t = copy[lang];

  return (
    <article className="group flex flex-col overflow-hidden rounded-xl bg-white dark:bg-[#14171D] border border-slate-200/80 dark:border-white/[0.07] transition-colors">
      <button
        type="button"
        onClick={() => onPlay(item)}
        className="relative block w-full text-start focus-visible:outline-2 focus-visible:outline-[#FF6B1A] cursor-pointer"
        aria-label={`${t.actions.play}: ${item.title}`}
      >
        <MediaThumb
          src={item.thumbnail}
          alt={item.title}
          kind={item.kind}
          durationSec={item.durationSec}
        />
        <span className="pointer-events-none absolute inset-0 flex items-center justify-center opacity-0 transition-opacity duration-150 group-hover:opacity-100 bg-black/30">
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-[#FF6B1A] text-white shadow-md">
            <Play className="h-5 w-5 fill-current ms-0.5" />
          </span>
        </span>
      </button>

      <div className="flex flex-1 flex-col justify-between p-4 gap-3.5">
        <div className="space-y-1">
          <h3 className="line-clamp-2 text-[15px] font-semibold leading-snug text-slate-900 dark:text-[#F3F4F6]">
            {item.title}
          </h3>
          <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 truncate">
            <span className="truncate">{item.author}</span>
            <span aria-hidden="true">·</span>
            <span className="shrink-0">{item.source}</span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onDownload(item)}
            className="flex flex-1 min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[#FF6B1A] px-4 py-2 text-sm font-semibold text-white hover:bg-[#E85C10] active:scale-[0.98] transition-all whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ArrowDownToLine className="h-4 w-4 shrink-0" />
            <span>{t.actions.download}</span>
          </button>

          <button
            type="button"
            onClick={() => onPlay(item)}
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg bg-slate-100 dark:bg-white/[0.06] text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-white/[0.12] transition-colors shrink-0 cursor-pointer"
            aria-label={t.actions.play}
          >
            <Play className="h-4 w-4" />
          </button>
        </div>
      </div>
    </article>
  );
}
