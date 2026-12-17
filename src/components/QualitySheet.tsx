import { useState } from 'react';
import { AlertCircle, ArrowDownToLine, Film, KeyRound, Loader2, Music2, Play, Server, X } from 'lucide-react';
import type { AppLanguage, FormatOption, MediaItem } from '../types/media';
import { copy, formatDuration } from '../i18n/translations';
import { MediaThumb } from './MediaThumb';

interface QualitySheetProps {
  open: boolean;
  loading: boolean;
  item: MediaItem | null;
  errorMessage?: string;
  previewOnly?: boolean;
  needsCookies?: boolean;
  cookiesText: string;
  externalApiUrl: string;
  lang: AppLanguage;
  onClose: () => void;
  onSelectFormat: (item: MediaItem, format: FormatOption) => void;
  onPlay: (item: MediaItem) => void;
  onOpenConverter: () => void;
  onSaveConfigAndRetry: (cookies: string, externalApiUrl: string) => void;
}

export function QualitySheet({
  open,
  loading,
  item,
  errorMessage,
  previewOnly,
  needsCookies,
  cookiesText,
  externalApiUrl,
  lang,
  onClose,
  onSelectFormat,
  onPlay,
  onOpenConverter,
  onSaveConfigAndRetry,
}: QualitySheetProps) {
  const [draftCookies, setDraftCookies] = useState(cookiesText);
  const [draftServer, setDraftServer] = useState(externalApiUrl);

  if (!open) return null;

  const t = copy[lang];
  const audioFormats = item?.formats.filter((f) => f.kind === 'audio') ?? [];
  const videoFormats = item?.formats.filter((f) => f.kind === 'video') ?? [];

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-sm md:items-center md:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={t.sheet.title}
    >
      <div
        className="animate-sheet-up w-full max-w-xl rounded-t-2xl md:rounded-2xl bg-white dark:bg-[#14171D] border-t md:border border-slate-200 dark:border-white/[0.08] shadow-2xl max-h-[88vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="md:hidden pt-3 pb-1 flex justify-center">
          <div className="h-1.5 w-10 rounded-full bg-slate-300 dark:bg-slate-700" />
        </div>

        <div className="flex items-center justify-between gap-4 px-5 py-3.5 border-b border-slate-200/80 dark:border-white/[0.06]">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">{t.sheet.title}</h2>
          <button
            type="button"
            onClick={onClose}
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
            aria-label={t.actions.close}
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="overflow-y-auto p-5 space-y-5">
          {loading ? (
            <div className="flex flex-col items-center justify-center py-12 gap-3 text-slate-600 dark:text-slate-300">
              <Loader2 className="h-7 w-7 animate-spin text-[#FF6B1A]" />
              <p className="text-sm font-medium">{t.sheet.analyzingLink}</p>
            </div>
          ) : errorMessage && !item ? (
            <div className="rounded-xl bg-red-500/10 p-4 flex items-start gap-3 text-sm text-red-600 dark:text-red-400">
              <AlertCircle className="h-5 w-5 shrink-0 mt-0.5" />
              <p className="leading-relaxed">{errorMessage}</p>
            </div>
          ) : item ? (
            <>
              <div className="flex items-center gap-3.5 pb-4 border-b border-slate-200/80 dark:border-white/[0.06]">
                <MediaThumb
                  src={item.thumbnail}
                  alt={item.title}
                  kind={item.kind}
                  durationSec={item.durationSec}
                  className="w-28 shrink-0 rounded-lg"
                />
                <div className="min-w-0 flex-1">
                  <h3 className="line-clamp-2 text-sm font-bold text-slate-900 dark:text-white leading-snug">
                    {item.title}
                  </h3>
                  <div className="mt-1 flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                    <span className="truncate">{item.author}</span>
                    <span aria-hidden="true">·</span>
                    <span className="truncate">{item.source}</span>
                    {item.durationSec > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{formatDuration(item.durationSec)}</span>
                      </>
                    )}
                  </div>
                  {item.streamUrl && (
                    <button
                      type="button"
                      onClick={() => {
                        onPlay(item);
                        onClose();
                      }}
                      className="mt-2 inline-flex min-h-[36px] items-center gap-1.5 text-xs font-semibold text-[#FF6B1A] hover:underline cursor-pointer"
                    >
                      <Play className="h-3.5 w-3.5 fill-current" />
                      <span>{t.actions.play}</span>
                    </button>
                  )}
                </div>
              </div>

              {previewOnly ? (
                <div className="space-y-4">
                  <div className="rounded-xl bg-amber-500/10 p-4 flex items-start gap-2.5 text-amber-700 dark:text-amber-300">
                    <AlertCircle className="h-5 w-5 shrink-0 mt-0.5" />
                    <div className="space-y-1 text-sm">
                      <p className="font-semibold">{t.sheet.previewOnlyNotice}</p>
                      <p className="text-xs leading-relaxed opacity-90">
                        {errorMessage || t.sheet.trySampleOrConverter}
                      </p>
                    </div>
                  </div>

                  {needsCookies && (
                    <div className="space-y-3 pt-1">
                      <div className="space-y-1.5">
                        <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                          <Server className="h-4 w-4 text-[#FF6B1A]" />
                          <span>{t.sheet.externalServerTitle}</span>
                        </label>
                        <input
                          type="url"
                          value={draftServer}
                          onChange={(e) => setDraftServer(e.target.value)}
                          placeholder={t.sheet.externalServerPlaceholder}
                          dir="ltr"
                          className="w-full min-h-[44px] rounded-lg bg-slate-50 dark:bg-[#0B0D10] border border-slate-200 dark:border-white/[0.08] px-3 font-mono text-xs text-slate-800 dark:text-slate-200 focus:border-[#FF6B1A] focus:outline-none"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                          <KeyRound className="h-4 w-4 text-[#FF6B1A]" />
                          <span>{t.sheet.cookiesTitle}</span>
                        </label>
                        <textarea
                          rows={3}
                          value={draftCookies}
                          onChange={(e) => setDraftCookies(e.target.value)}
                          placeholder={t.sheet.cookiesPlaceholder}
                          dir="ltr"
                          className="w-full rounded-lg bg-slate-50 dark:bg-[#0B0D10] border border-slate-200 dark:border-white/[0.08] p-3 font-mono text-xs text-slate-800 dark:text-slate-200 focus:border-[#FF6B1A] focus:outline-none"
                        />
                      </div>

                      <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                        {t.sheet.cookiesHint}
                      </p>
                      <button
                        type="button"
                        disabled={!draftCookies.trim() && !draftServer.trim()}
                        onClick={() => onSaveConfigAndRetry(draftCookies, draftServer)}
                        className="w-full min-h-[44px] rounded-lg bg-[#FF6B1A] px-4 py-2 text-sm font-semibold text-white hover:bg-[#E85C10] disabled:opacity-45 cursor-pointer"
                      >
                        {t.sheet.reanalyzeWithCookies}
                      </button>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenConverter();
                    }}
                    className="w-full min-h-[44px] rounded-lg bg-slate-100 dark:bg-white/[0.08] px-4 py-2 text-sm font-semibold text-slate-800 dark:text-white hover:bg-slate-200 dark:hover:bg-white/[0.14] transition-colors cursor-pointer"
                  >
                    {t.nav.converter}
                  </button>
                </div>
              ) : (
                <>
                  {audioFormats.length > 0 && (
                    <section className="space-y-2">
                      <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 dark:text-slate-400">
                        <Music2 className="h-4 w-4 text-[#FF6B1A]" />
                        <span>{t.sheet.musicSection}</span>
                      </div>
                      <div className="divide-y divide-slate-200/70 dark:divide-white/[0.06] rounded-xl bg-slate-50 dark:bg-[#0B0D10]/70 border border-slate-200/80 dark:border-white/[0.06]">
                        {audioFormats.map((fmt) => (
                          <button
                            key={fmt.id}
                            type="button"
                            onClick={() => onSelectFormat(item, fmt)}
                            className="flex w-full min-h-[56px] items-center justify-between gap-3 px-4 py-2.5 text-start hover:bg-slate-100 dark:hover:bg-white/[0.04] transition-colors first:rounded-t-xl last:rounded-b-xl cursor-pointer"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#FF6B1A]/15 text-[#FF6B1A]">
                                <Music2 className="h-4 w-4" />
                              </span>
                              <div className="min-w-0">
                                <div className="font-mono text-sm font-semibold text-slate-900 dark:text-white">
                                  {fmt.label}
                                </div>
                                <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                                  {fmt.subLabel}
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-3 shrink-0">
                              {fmt.estimatedSizeMB && (
                                <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                                  ~{fmt.estimatedSizeMB} MB
                                </span>
                              )}
                              <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#FF6B1A] text-white">
                                <ArrowDownToLine className="h-4 w-4" />
                              </span>
                            </div>
                          </button>
                        ))}
                      </div>
                    </section>
                  )}

                  {videoFormats.length > 0 && (
                    <section className="space-y-2">
                      <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 dark:text-slate-400">
                        <Film className="h-4 w-4 text-[#FF6B1A]" />
                        <span>{t.sheet.videoSection}</span>
                      </div>
                      <div className="divide-y divide-slate-200/70 dark:divide-white/[0.06] rounded-xl bg-slate-50 dark:bg-[#0B0D10]/70 border border-slate-200/80 dark:border-white/[0.06]">
                        {videoFormats.map((fmt) => (
                          <button
                            key={fmt.id}
                            type="button"
                            onClick={() => onSelectFormat(item, fmt)}
                            className="flex w-full min-h-[56px] items-center justify-between gap-3 px-4 py-2.5 text-start hover:bg-slate-100 dark:hover:bg-white/[0.04] transition-colors first:rounded-t-xl last:rounded-b-xl cursor-pointer"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-200/80 dark:bg-white/[0.08] text-slate-700 dark:text-slate-200">
                                <Film className="h-4 w-4" />
                              </span>
                              <div className="min-w-0">
                                <div className="font-mono text-sm font-semibold text-slate-900 dark:text-white">
                                  {fmt.label}
                                </div>
                                <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                                  {fmt.subLabel}
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-3 shrink-0">
                              {fmt.estimatedSizeMB && (
                                <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                                  ~{fmt.estimatedSizeMB} MB
                                </span>
                              )}
                              <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#FF6B1A] text-white">
                                <ArrowDownToLine className="h-4 w-4" />
                              </span>
                            </div>
                          </button>
                        ))}
                      </div>
                    </section>
                  )}
                </>
              )}
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
