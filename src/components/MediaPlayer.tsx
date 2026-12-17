import { useEffect, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  ChevronDown,
  ChevronUp,
  Clock,
  Maximize2,
  Pause,
  PictureInPicture2,
  Play,
  Repeat,
  RotateCcw,
  RotateCw,
  X,
} from 'lucide-react';
import type { AppLanguage, MediaItem } from '../types/media';
import { copy, formatDuration } from '../i18n/translations';
import { MediaThumb } from './MediaThumb';

interface MediaPlayerProps {
  item: MediaItem | null;
  lang: AppLanguage;
  onClose: () => void;
  onRequestDownload: (item: MediaItem) => void;
}

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5, 2] as const;
const SLEEP_OPTIONS = [0, 15, 30, 60] as const;

export function MediaPlayer({ item, lang, onClose, onRequestDownload }: MediaPlayerProps) {
  const t = copy[lang];
  const mediaRef = useRef<HTMLVideoElement | null>(null);

  const [expanded, setExpanded] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [speedIndex, setSpeedIndex] = useState(1);
  const [loop, setLoop] = useState(false);
  const [sleepMinutes, setSleepMinutes] = useState<number>(0);

  useEffect(() => {
    if (!item) return;
    setCurrentTime(0);
    setDuration(item.durationSec || 0);
    setPlaying(true);
    if (item.kind === 'video') {
      setExpanded(true);
    }
  }, [item]);

  useEffect(() => {
    const el = mediaRef.current;
    if (!el || !item?.streamUrl) return;
    el.playbackRate = SPEED_OPTIONS[speedIndex];
    el.loop = loop;
  }, [speedIndex, loop, item]);

  useEffect(() => {
    if (!sleepMinutes) return;
    const ms = sleepMinutes * 60 * 1000;
    const timer = setTimeout(() => {
      mediaRef.current?.pause();
      setPlaying(false);
      setSleepMinutes(0);
    }, ms);
    return () => clearTimeout(timer);
  }, [sleepMinutes]);

  if (!item) return null;

  const togglePlay = () => {
    const el = mediaRef.current;
    if (!el) return;
    if (el.paused) {
      el.play().catch(() => {});
      setPlaying(true);
    } else {
      el.pause();
      setPlaying(false);
    }
  };

  const seekBy = (delta: number) => {
    const el = mediaRef.current;
    if (!el) return;
    el.currentTime = Math.max(0, Math.min(el.duration || duration, el.currentTime + delta));
  };

  const handlePiP = async () => {
    const el = mediaRef.current;
    if (!el || item.kind !== 'video') return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if ('requestPictureInPicture' in el) {
        await el.requestPictureInPicture();
      }
    } catch {
      // Ignore unsupported PiP
    }
  };

  const cycleSleep = () => {
    const idx = SLEEP_OPTIONS.indexOf(sleepMinutes as (typeof SLEEP_OPTIONS)[number]);
    const next = SLEEP_OPTIONS[(idx + 1) % SLEEP_OPTIONS.length];
    setSleepMinutes(next);
  };

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <>
      {/* Hidden or Expanded Video/Audio Element mounted consistently so playback never interrupts on expand/minimize */}
      <div
        className={
          expanded
            ? 'fixed inset-0 z-50 flex flex-col bg-[#0D0F12] text-white'
            : 'fixed bottom-[68px] lg:bottom-4 inset-x-3 lg:inset-x-auto lg:end-6 lg:w-[400px] z-40 rounded-2xl bg-white/95 dark:bg-[#1B1F27]/95 backdrop-blur-md border border-slate-200 dark:border-white/[0.1] shadow-2xl overflow-hidden'
        }
      >
        {expanded && (
          <div className="flex items-center justify-between gap-4 px-4 py-3 border-b border-white/[0.08]">
            <button
              type="button"
              onClick={() => setExpanded(false)}
              className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-300 hover:bg-white/[0.08] cursor-pointer"
              aria-label={t.player.collapse}
            >
              <ChevronDown className="h-6 w-6" />
            </button>
            <span className="text-xs font-semibold text-slate-400">{t.player.nowPlaying}</span>
            <button
              type="button"
              onClick={onClose}
              className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-300 hover:bg-white/[0.08] cursor-pointer"
              aria-label={t.actions.close}
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        )}

        {/* Media Viewport */}
        <div
          className={
            expanded
              ? 'flex-1 flex flex-col items-center justify-center p-4 md:p-8 overflow-y-auto'
              : 'hidden'
          }
        >
          <div className="w-full max-w-3xl space-y-6">
            {item.kind === 'video' ? (
              <div className="relative overflow-hidden rounded-2xl bg-black aspect-video shadow-2xl">
                <video
                  ref={mediaRef}
                  src={item.streamUrl}
                  autoPlay
                  playsInline
                  onPlay={() => setPlaying(true)}
                  onPause={() => setPlaying(false)}
                  onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                  onLoadedMetadata={(e) => {
                    if (e.currentTarget.duration && Number.isFinite(e.currentTarget.duration)) {
                      setDuration(e.currentTarget.duration);
                    }
                  }}
                  onEnded={() => setPlaying(false)}
                  className="h-full w-full object-contain"
                />
              </div>
            ) : (
              <div className="mx-auto max-w-sm">
                <MediaThumb
                  src={item.thumbnail}
                  alt={item.title}
                  kind="audio"
                  aspect="square"
                  className="rounded-3xl shadow-2xl"
                />
              </div>
            )}

            {/* Track Info */}
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <h2 className="text-lg md:text-xl font-bold text-white leading-snug">{item.title}</h2>
                <p className="mt-1 text-sm text-slate-400">{item.author}</p>
              </div>
              {!item.isOffline && (
                <button
                  type="button"
                  onClick={() => onRequestDownload(item)}
                  className="flex min-h-[44px] items-center gap-2 rounded-xl bg-[#FF6B1A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#E85C10] shrink-0 cursor-pointer"
                >
                  <ArrowDownToLine className="h-4 w-4" />
                  <span>{t.actions.download}</span>
                </button>
              )}
            </div>

            {/* Scrubber */}
            <div className="space-y-1.5">
              <input
                type="range"
                min={0}
                max={duration || 100}
                value={currentTime}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (mediaRef.current) mediaRef.current.currentTime = val;
                  setCurrentTime(val);
                }}
                className="w-full accent-[#FF6B1A] cursor-pointer"
                aria-label="Seek timeline"
              />
              <div className="flex items-center justify-between font-mono text-xs text-slate-400 tabular-nums">
                <span>{formatDuration(currentTime)}</span>
                <span>{formatDuration(duration)}</span>
              </div>
            </div>

            {/* Transport & Utility Controls */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSpeedIndex((i) => (i + 1) % SPEED_OPTIONS.length)}
                  className="min-h-[44px] rounded-xl bg-white/[0.08] px-3 font-mono text-xs font-semibold text-slate-200 hover:bg-white/[0.14] cursor-pointer tabular-nums"
                  title={t.player.speed}
                >
                  {SPEED_OPTIONS[speedIndex]}x
                </button>
                <button
                  type="button"
                  onClick={() => setLoop((v) => !v)}
                  className={`flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl transition-colors cursor-pointer ${
                    loop ? 'bg-[#FF6B1A] text-white' : 'bg-white/[0.08] text-slate-300 hover:bg-white/[0.14]'
                  }`}
                  aria-label={t.player.loop}
                  title={t.player.loop}
                >
                  <Repeat className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={cycleSleep}
                  className={`flex min-h-[44px] items-center gap-1.5 rounded-xl px-3 text-xs font-medium transition-colors cursor-pointer ${
                    sleepMinutes > 0
                      ? 'bg-[#FF6B1A] text-white'
                      : 'bg-white/[0.08] text-slate-300 hover:bg-white/[0.14]'
                  }`}
                  title={t.player.sleepTimer}
                >
                  <Clock className="h-4 w-4" />
                  <span className="font-mono tabular-nums">
                    {sleepMinutes > 0 ? `${sleepMinutes}m` : t.player.sleepOff}
                  </span>
                </button>
              </div>

              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => seekBy(-10)}
                  className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full bg-white/[0.08] text-white hover:bg-white/[0.14] cursor-pointer"
                  aria-label="-10s"
                >
                  <RotateCcw className="h-5 w-5" />
                </button>
                <button
                  type="button"
                  onClick={togglePlay}
                  className="flex h-14 w-14 items-center justify-center rounded-full bg-[#FF6B1A] text-white shadow-lg hover:bg-[#E85C10] cursor-pointer"
                  aria-label={playing ? 'Pause' : 'Play'}
                >
                  {playing ? <Pause className="h-6 w-6 fill-current" /> : <Play className="h-6 w-6 fill-current ms-0.5" />}
                </button>
                <button
                  type="button"
                  onClick={() => seekBy(10)}
                  className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full bg-white/[0.08] text-white hover:bg-white/[0.14] cursor-pointer"
                  aria-label="+10s"
                >
                  <RotateCw className="h-5 w-5" />
                </button>
              </div>

              <div className="flex items-center gap-2">
                {item.kind === 'video' && (
                  <button
                    type="button"
                    onClick={handlePiP}
                    className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl bg-white/[0.08] text-slate-300 hover:bg-white/[0.14] cursor-pointer"
                    aria-label={t.player.pip}
                    title={t.player.pip}
                  >
                    <PictureInPicture2 className="h-4 w-4" />
                  </button>
                )}
                {item.kind === 'video' && (
                  <button
                    type="button"
                    onClick={() => mediaRef.current?.requestFullscreen?.().catch(() => {})}
                    className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl bg-white/[0.08] text-slate-300 hover:bg-white/[0.14] cursor-pointer"
                    aria-label="Fullscreen"
                  >
                    <Maximize2 className="h-4 w-4" />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Keep audio element mounted when item.kind === 'audio' (hidden video tag works seamlessly for both audio & video) */}
        {item.kind === 'audio' && (
          <video
            ref={mediaRef}
            src={item.streamUrl}
            autoPlay
            playsInline
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
            onLoadedMetadata={(e) => {
              if (e.currentTarget.duration && Number.isFinite(e.currentTarget.duration)) {
                setDuration(e.currentTarget.duration);
              }
            }}
            onEnded={() => setPlaying(false)}
            className="hidden"
          />
        )}

        {/* Mini Player Bar */}
        {!expanded && (
          <div>
            <div className="h-0.5 w-full bg-slate-200 dark:bg-white/[0.08]">
              <div
                className="h-full bg-[#FF6B1A] transition-all duration-150"
                style={{ width: `${progressPct}%` }}
              />
            </div>
            <div className="flex items-center gap-3 p-2.5">
              <button
                type="button"
                onClick={() => setExpanded(true)}
                className="flex min-w-0 flex-1 items-center gap-3 text-start cursor-pointer"
              >
                <MediaThumb
                  src={item.thumbnail}
                  alt={item.title}
                  kind={item.kind}
                  aspect="square"
                  className="h-11 w-11 shrink-0 rounded-xl"
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-bold text-slate-900 dark:text-white">
                    {item.title}
                  </div>
                  <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                    {item.author} · <span className="font-mono tabular-nums">{formatDuration(currentTime)}</span>
                  </div>
                </div>
              </button>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={togglePlay}
                  className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl bg-[#FF6B1A] text-white hover:bg-[#E85C10] cursor-pointer"
                  aria-label={playing ? 'Pause' : 'Play'}
                >
                  {playing ? <Pause className="h-4 w-4 fill-current" /> : <Play className="h-4 w-4 fill-current ms-0.5" />}
                </button>
                <button
                  type="button"
                  onClick={() => setExpanded(true)}
                  className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.08] cursor-pointer"
                  aria-label={t.player.expand}
                >
                  <ChevronUp className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 dark:hover:bg-white/[0.08] cursor-pointer"
                  aria-label={t.actions.close}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
