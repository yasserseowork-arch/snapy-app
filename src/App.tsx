import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  FileAudio,
  Film,
  FolderDown,
  Globe,
  Home,
  KeyRound,
  Moon,
  Music2,
  Play,
  Search,
  Server,
  Sun,
  X,
} from 'lucide-react';
import type {
  AnalyzeResponse,
  AppLanguage,
  DownloadTask,
  FormatOption,
  MediaItem,
  NavTab,
  ThemeMode,
} from './types/media';
import { copy, formatBytes } from './i18n/translations';
import {
  deleteMediaBlob,
  getMediaBlob,
  loadSavedTasks,
  persistTasks,
  saveMediaBlob,
} from './utils/storage';
import { BrandLogo } from './components/BrandLogo';
import { MediaCard } from './components/MediaCard';
import { MediaThumb } from './components/MediaThumb';
import { QualitySheet } from './components/QualitySheet';
import { DownloadsView } from './components/DownloadsView';
import { ConverterView } from './components/ConverterView';
import { MediaPlayer } from './components/MediaPlayer';
import { OfflineNotice, PWAInstallButton } from './components/PWAInstallButton';

const SAMPLE_VIDEO_URL =
  'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4';
const SAMPLE_AUDIO_URL = 'https://soundcloud.com/forss/flickermood';
const SAMPLE_TIKTOK_URL = 'https://www.tiktok.com/@scout2015/video/6718335390845095173';
const SAMPLE_YOUTUBE_URL = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';

const COOKIES_STORAGE_KEY = 'snappure_cookies_v1';
const EXTERNAL_API_STORAGE_KEY = 'snappure_external_api_v1';

export default function App() {
  const [lang, setLang] = useState<AppLanguage>(() => {
    const saved = localStorage.getItem('snappure_lang');
    return saved === 'en' ? 'en' : 'ar';
  });
  const [theme, setTheme] = useState<ThemeMode>(() => {
    const saved = localStorage.getItem('snappure_theme');
    return saved === 'light' ? 'light' : 'dark';
  });

  const [activeTab, setActiveTab] = useState<NavTab>('home');
  const [queryInput, setQueryInput] = useState('');
  const [activeSearch, setActiveSearch] = useState('');

  const [searchResults, setSearchResults] = useState<MediaItem[]>([]);
  const [loadingSearch, setLoadingSearch] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  const [cookiesText, setCookiesText] = useState<string>(() => {
    return localStorage.getItem(COOKIES_STORAGE_KEY) || '';
  });
  const [externalApiUrl, setExternalApiUrl] = useState<string>(() => {
    return localStorage.getItem(EXTERNAL_API_STORAGE_KEY) || '';
  });
  const [cookiesModalOpen, setCookiesModalOpen] = useState(false);
  const [cookiesDraft, setCookiesDraft] = useState(cookiesText);
  const [externalApiDraft, setExternalApiDraft] = useState(externalApiUrl);

  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetLoading, setSheetLoading] = useState(false);
  const [sheetItem, setSheetItem] = useState<MediaItem | null>(null);
  const [sheetError, setSheetError] = useState<string | undefined>(undefined);
  const [sheetPreviewOnly, setSheetPreviewOnly] = useState(false);
  const [sheetNeedsCookies, setSheetNeedsCookies] = useState(false);
  const [lastAnalyzedUrl, setLastAnalyzedUrl] = useState('');

  const [tasks, setTasks] = useState<DownloadTask[]>(() => loadSavedTasks());
  const abortControllersRef = useRef<Map<string, AbortController>>(new Map());

  const [playingItem, setPlayingItem] = useState<MediaItem | null>(null);
  const activeObjectUrlRef = useRef<string | null>(null);

  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const t = copy[lang];
  const DirChevron = lang === 'ar' ? ChevronLeft : ChevronRight;

  useEffect(() => {
    const root = document.documentElement;
    root.lang = lang;
    root.dir = lang === 'ar' ? 'rtl' : 'ltr';
    localStorage.setItem('snappure_lang', lang);
  }, [lang]);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', theme === 'dark');
    localStorage.setItem('snappure_theme', theme);
  }, [theme]);

  useEffect(() => {
    persistTasks(tasks);
  }, [tasks]);

  useEffect(() => {
    if (!toastMsg) return;
    const timer = setTimeout(() => setToastMsg(null), 3200);
    return () => clearTimeout(timer);
  }, [toastMsg]);

  const saveConfigLocally = (cookiesValue: string, serverValue: string) => {
    const trimmedCookies = cookiesValue.trim();
    const trimmedServer = serverValue.trim();
    setCookiesText(trimmedCookies);
    setCookiesDraft(trimmedCookies);
    setExternalApiUrl(trimmedServer);
    setExternalApiDraft(trimmedServer);

    if (trimmedCookies) {
      localStorage.setItem(COOKIES_STORAGE_KEY, trimmedCookies);
    } else {
      localStorage.removeItem(COOKIES_STORAGE_KEY);
    }

    if (trimmedServer) {
      localStorage.setItem(EXTERNAL_API_STORAGE_KEY, trimmedServer);
    } else {
      localStorage.removeItem(EXTERNAL_API_STORAGE_KEY);
    }
  };

  const runSearch = useCallback(async (q: string) => {
    const trimmed = q.trim();
    if (!trimmed) {
      setSearchResults([]);
      setSearchError(null);
      return;
    }
    setLoadingSearch(true);
    setSearchError(null);
    try {
      const params = new URLSearchParams({ category: 'all', q: trimmed });
      const res = await fetch(`/api/discover?${params.toString()}`);
      if (!res.ok) throw new Error('تعذر إتمام البحث');
      const data = (await res.json()) as { items?: MediaItem[] };
      setSearchResults(Array.isArray(data.items) ? data.items : []);
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'تعذر الاتصال بالخادم');
    } finally {
      setLoadingSearch(false);
    }
  }, []);

  const isProbablyUrl = (value: string) => /^https?:\/\/\S+/i.test(value.trim());

  const analyzeUrl = async (
    rawUrl: string,
    overrideCookies?: string,
    overrideServer?: string
  ) => {
    const trimmedUrl = rawUrl.trim();
    setLastAnalyzedUrl(trimmedUrl);
    setSheetOpen(true);
    setSheetLoading(true);
    setSheetItem(null);
    setSheetError(undefined);
    setSheetPreviewOnly(false);
    setSheetNeedsCookies(false);

    try {
      const activeCookies = overrideCookies !== undefined ? overrideCookies : cookiesText;
      const activeServer = overrideServer !== undefined ? overrideServer : externalApiUrl;
      const res = await fetch('/api/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: trimmedUrl,
          cookiesText: activeCookies || undefined,
          externalApiUrl: activeServer || undefined,
        }),
      });
      const data = (await res.json()) as AnalyzeResponse;
      if (data.item) {
        setSheetItem(data.item);
        setSheetPreviewOnly(Boolean(data.previewOnly));
        setSheetNeedsCookies(Boolean(data.needsCookies));
        setSheetError(data.reason);
      } else {
        setSheetError(data.reason || 'تعذر تحليل هذا الرابط.');
      }
    } catch {
      setSheetError('حدث خطأ أثناء الاتصال بخدمة تحليل الروابط.');
    } finally {
      setSheetLoading(false);
    }
  };

  const handleSearchOrAnalyzeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = queryInput.trim();
    if (!trimmed) {
      setActiveSearch('');
      setSearchResults([]);
      return;
    }
    if (isProbablyUrl(trimmed)) {
      analyzeUrl(trimmed);
    } else {
      setActiveSearch(trimmed);
      setActiveTab('home');
      runSearch(trimmed);
    }
  };

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        setQueryInput(text);
        if (isProbablyUrl(text)) {
          analyzeUrl(text);
        }
      }
    } catch {
      // Clipboard permission denied — keep input focused
    }
  };

  const openQualityForItem = (item: MediaItem) => {
    setSheetItem(item);
    setSheetLoading(false);
    setSheetError(undefined);
    setSheetPreviewOnly(false);
    setSheetNeedsCookies(false);
    setSheetOpen(true);
  };

  const startDownload = async (item: MediaItem, format: FormatOption) => {
    setSheetOpen(false);
    const taskId = `dl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const controller = new AbortController();
    abortControllersRef.current.set(taskId, controller);

    const ext = format.format;
    const cleanName = `${item.title.replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 60) || 'snappure'}.${ext}`;
    const engine = format.engine || item.engine || 'direct';
    const isTranscoding =
      engine === 'ytdlp' ||
      engine === 'cobalt' ||
      !(format.format === 'mp4' && format.quality === 'original');

    const initialTask: DownloadTask = {
      id: taskId,
      mediaId: item.id,
      title: item.title,
      author: item.author,
      thumbnail: item.thumbnail,
      durationSec: item.durationSec,
      format,
      status: isTranscoding ? 'converting' : 'downloading',
      progress: isTranscoding ? 12 : 4,
      downloadedBytes: 0,
      totalBytes: Math.round((format.estimatedSizeMB || 4) * 1024 * 1024),
      createdAt: Date.now(),
      mimeType: ext === 'mp3' ? 'audio/mpeg' : ext === 'm4a' ? 'audio/mp4' : 'video/mp4',
      fileName: cleanName,
    };

    setTasks((prev) => [initialTask, ...prev]);
    setToastMsg(lang === 'ar' ? `بدأ تحميل: ${item.title}` : `Downloading: ${item.title}`);

    try {
      const targetUrl =
        format.directUrl ||
        (engine === 'ytdlp' || engine === 'cobalt' ? item.pageUrl || item.streamUrl : item.streamUrl);
      const response = await fetch('/api/download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          url: targetUrl,
          format: format.format,
          quality: format.quality,
          title: item.title,
          engine,
          cookiesText: cookiesText || undefined,
          externalApiUrl: externalApiUrl || undefined,
        }),
      });

      if (!response.ok || !response.body) {
        const errPayload = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(errPayload.error || 'تعذر تنزيل الملف من الخادم');
      }

      const contentLength = Number(response.headers.get('content-length') || 0);
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let received = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        received += value.byteLength;
        const pct =
          contentLength > 0
            ? Math.min(98, Math.round((received / contentLength) * 100))
            : Math.min(92, Math.round(25 + received / (1024 * 60)));

        setTasks((prev) =>
          prev.map((task) =>
            task.id === taskId
              ? {
                  ...task,
                  status: 'downloading',
                  downloadedBytes: received,
                  totalBytes: contentLength || task.totalBytes,
                  progress: pct,
                }
              : task
          )
        );
      }

      const blobParts = chunks.map((chunk) => new Uint8Array(chunk));
      const blob = new Blob(blobParts, {
        type: response.headers.get('content-type') || initialTask.mimeType,
      });

      await saveMediaBlob(taskId, blob);

      setTasks((prev) =>
        prev.map((task) =>
          task.id === taskId
            ? {
                ...task,
                status: 'completed',
                progress: 100,
                downloadedBytes: blob.size,
                totalBytes: blob.size,
                mimeType: blob.type || task.mimeType,
              }
            : task
        )
      );

      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = cleanName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(objUrl), 5000);

      setToastMsg(lang === 'ar' ? `تم حفظ: ${cleanName}` : `Saved: ${cleanName}`);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setTasks((prev) => prev.filter((task) => task.id !== taskId));
      } else {
        const msg = err instanceof Error ? err.message : 'فشل التحميل';
        setTasks((prev) =>
          prev.map((task) =>
            task.id === taskId ? { ...task, status: 'error', errorMessage: msg } : task
          )
        );
      }
    } finally {
      abortControllersRef.current.delete(taskId);
    }
  };

  const handleCancelTask = (taskId: string) => {
    const controller = abortControllersRef.current.get(taskId);
    controller?.abort();
    setTasks((prev) => prev.filter((task) => task.id !== taskId));
  };

  const handleRemoveTask = async (taskId: string) => {
    await deleteMediaBlob(taskId).catch(() => {});
    setTasks((prev) => prev.filter((task) => task.id !== taskId));
  };

  const handlePlayOnlineItem = (item: MediaItem) => {
    if (!item.streamUrl) {
      openQualityForItem(item);
      return;
    }
    if (activeObjectUrlRef.current) {
      URL.revokeObjectURL(activeObjectUrlRef.current);
      activeObjectUrlRef.current = null;
    }
    setPlayingItem(item);
  };

  const handlePlayOfflineTask = async (task: DownloadTask) => {
    const blob = await getMediaBlob(task.id);
    if (!blob) {
      setToastMsg(lang === 'ar' ? 'تعذر العثور على الملف المحلي' : 'Offline file not found');
      return;
    }
    if (activeObjectUrlRef.current) {
      URL.revokeObjectURL(activeObjectUrlRef.current);
    }
    const objUrl = URL.createObjectURL(blob);
    activeObjectUrlRef.current = objUrl;

    setPlayingItem({
      id: task.id,
      title: task.title,
      author: task.author,
      thumbnail: task.thumbnail,
      durationSec: task.durationSec,
      source: 'Offline Library',
      category: task.format.kind === 'audio' ? 'music' : 'video',
      kind: task.format.kind,
      streamUrl: objUrl,
      formats: [task.format],
      isOffline: true,
    });
  };

  const handleExportTask = async (task: DownloadTask) => {
    const blob = await getMediaBlob(task.id);
    if (!blob) return;
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objUrl;
    a.download = task.fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(objUrl), 4000);
  };

  const triggerQuickSample = (url: string) => {
    setQueryInput(url);
    analyzeUrl(url);
  };

  const activeDownloadsCount = tasks.filter(
    (task) => task.status === 'downloading' || task.status === 'converting' || task.status === 'queued'
  ).length;
  const completedTasks = tasks.filter((task) => task.status === 'completed');

  const quickPresetRows = [
    {
      id: 'preset-video',
      title: lang === 'ar' ? 'For Bigger Blazes — مقطع فيديو HD' : 'For Bigger Blazes — HD Video Sample',
      meta: 'MP4 · 1080p / MP3',
      kind: 'video' as const,
      thumb: '/src/assets/images/category_cinema_cover_1797498572861.jpg',
      url: SAMPLE_VIDEO_URL,
    },
    {
      id: 'preset-audio',
      title: 'Forss — Flickermood (SoundCloud)',
      meta: 'SoundCloud · MP3 320K / M4A',
      kind: 'audio' as const,
      thumb: '/src/assets/images/category_music_cover_1797498572686.jpg',
      url: SAMPLE_AUDIO_URL,
    },
  ];

  return (
    <div className="min-h-screen bg-[#F5F6F8] text-slate-900 dark:bg-[#0B0D10] dark:text-[#F3F4F6] pb-24 md:pb-12 transition-colors">
      {/* Strict 3-Zone Top Navigation Bar */}
      <header className="sticky top-0 z-30 h-14 md:h-16 bg-white/95 dark:bg-[#0B0D10]/95 backdrop-blur-md border-b border-slate-200/80 dark:border-white/[0.07]">
        <div className="mx-auto flex h-full max-w-6xl items-center justify-between gap-8 px-4 md:px-6">
          {/* Zone 1: Single-line Brand Wordmark */}
          <button
            type="button"
            onClick={() => {
              setActiveTab('home');
              setActiveSearch('');
              setSearchResults([]);
              setQueryInput('');
            }}
            className="flex items-center gap-2.5 text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            <BrandLogo className="h-8 w-8 shrink-0" />
            <span className="font-display">{t.brand}</span>
          </button>

          {/* Zone 2: Clean Single-Line Nav Links */}
          <nav className="hidden md:flex items-center gap-7 text-sm font-medium">
            {(
              [
                { key: 'home', label: t.nav.home },
                {
                  key: 'downloads',
                  label:
                    activeDownloadsCount > 0
                      ? `${t.nav.downloads} (${activeDownloadsCount})`
                      : t.nav.downloads,
                },
                { key: 'converter', label: t.nav.converter },
              ] as const
            ).map((navItem) => (
              <button
                key={navItem.key}
                type="button"
                onClick={() => setActiveTab(navItem.key)}
                className={`relative py-5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeTab === navItem.key
                    ? 'text-slate-900 dark:text-white font-semibold'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {navItem.label}
                {activeTab === navItem.key && (
                  <span className="absolute inset-x-0 bottom-0 h-0.5 bg-[#FF6B1A]" />
                )}
              </button>
            ))}
          </nav>

          {/* Zone 3: Single Primary Action */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab('downloads')}
              className="flex min-h-[40px] items-center gap-2 rounded-lg bg-slate-900 dark:bg-white/[0.08] px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:hover:bg-white/[0.14] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              aria-label={t.nav.downloads}
            >
              <ArrowDownToLine className="h-4 w-4 text-[#FF6B1A]" />
              <span>{t.nav.downloads}</span>
              <span className="font-mono text-slate-300 tabular-nums">{completedTasks.length}</span>
            </button>
          </div>
        </div>
      </header>

      <OfflineNotice lang={lang} />

      <main className="mx-auto max-w-6xl px-4 md:px-6 pt-5 md:pt-8 space-y-8">
        {/* Clean Utility Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/70 dark:border-white/[0.06] pb-3.5">
          <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
            {t.hero.supportedLine}
          </p>

          <div className="flex items-center gap-2">
            <PWAInstallButton lang={lang} />
            <button
              type="button"
              onClick={() => {
                setCookiesDraft(cookiesText);
                setExternalApiDraft(externalApiUrl);
                setCookiesModalOpen(true);
              }}
              className={`flex min-h-[38px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                cookiesText || externalApiUrl
                  ? 'bg-[#FF6B1A]/10 border-[#FF6B1A]/40 text-[#FF6B1A]'
                  : 'bg-white dark:bg-[#14171D] border-slate-200/80 dark:border-white/[0.08] text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-white/20'
              }`}
            >
              <Server className="h-3.5 w-3.5 text-[#FF6B1A]" />
              <span>{t.actions.cookiesSettings}</span>
            </button>
            <button
              type="button"
              onClick={() => setLang((l) => (l === 'ar' ? 'en' : 'ar'))}
              className="flex min-h-[38px] items-center gap-1.5 rounded-lg bg-white dark:bg-[#14171D] border border-slate-200/80 dark:border-white/[0.08] px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-white/20 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              aria-label="Toggle language"
            >
              <Globe className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
              <span>{lang === 'ar' ? 'English' : 'العربية'}</span>
            </button>
            <button
              type="button"
              onClick={() => setTheme((m) => (m === 'dark' ? 'light' : 'dark'))}
              className="flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg bg-white dark:bg-[#14171D] border border-slate-200/80 dark:border-white/[0.08] text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-white/20 transition-colors cursor-pointer"
              aria-label="Toggle theme"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4 text-[#FF6B1A]" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {activeTab === 'home' && (
          <>
            {/* Single Dominant Focal Anchor: Direct Link Command Bar */}
            <section className="mx-auto max-w-3xl py-2 md:py-6 space-y-5 text-center">
              <div className="space-y-2.5">
                <h1
                  className="text-2xl sm:text-3xl md:text-4xl font-bold tracking-tight text-slate-900 dark:text-white leading-tight mx-auto max-w-2xl"
                  style={{ textWrap: 'balance' }}
                >
                  {t.hero.title}
                </h1>
                <p className="text-sm md:text-[15px] text-slate-600 dark:text-slate-400 leading-relaxed mx-auto max-w-xl">
                  {t.hero.subtitle}
                </p>
              </div>

              <form onSubmit={handleSearchOrAnalyzeSubmit} className="space-y-3 text-start">
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 rounded-xl bg-white dark:bg-[#14171D] border border-slate-300/90 dark:border-white/[0.1] p-1.5 shadow-sm focus-within:border-[#FF6B1A]">
                  <div className="flex flex-1 items-center gap-2.5 px-3">
                    <Search className="h-4 w-4 shrink-0 text-slate-400" />
                    <input
                      type="text"
                      value={queryInput}
                      onChange={(e) => setQueryInput(e.target.value)}
                      placeholder={t.hero.placeholder}
                      className="w-full min-h-[44px] bg-transparent text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none"
                    />
                    {queryInput && (
                      <button
                        type="button"
                        onClick={() => {
                          setQueryInput('');
                          setActiveSearch('');
                          setSearchResults([]);
                        }}
                        className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
                        aria-label={t.actions.close}
                      >
                        <X className="h-4 w-4" />
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={handlePaste}
                      className="flex min-h-[44px] items-center gap-1.5 rounded-lg bg-slate-100 dark:bg-white/[0.06] px-3.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-white/[0.12] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <ClipboardPaste className="h-4 w-4 text-[#FF6B1A]" />
                      <span>{t.hero.paste}</span>
                    </button>
                    <button
                      type="submit"
                      className="flex-1 sm:flex-none min-h-[44px] rounded-lg bg-[#FF6B1A] px-6 text-sm font-semibold text-white hover:bg-[#E85C10] active:scale-[0.98] transition-all whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {t.hero.go}
                    </button>
                  </div>
                </div>

                {/* Interactive Quick-Test Platform Links (Functional, Unboxed) */}
                <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1.5 pt-1 text-xs text-slate-500 dark:text-slate-400">
                  <span>{lang === 'ar' ? 'اختبار فوري:' : 'Quick test:'}</span>
                  <button
                    type="button"
                    onClick={() => triggerQuickSample(SAMPLE_YOUTUBE_URL)}
                    className="font-medium text-slate-700 dark:text-slate-300 hover:text-[#FF6B1A] transition-colors cursor-pointer"
                  >
                    YouTube
                  </button>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => triggerQuickSample(SAMPLE_TIKTOK_URL)}
                    className="font-medium text-slate-700 dark:text-slate-300 hover:text-[#FF6B1A] transition-colors cursor-pointer"
                  >
                    TikTok
                  </button>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => triggerQuickSample(SAMPLE_AUDIO_URL)}
                    className="font-medium text-slate-700 dark:text-slate-300 hover:text-[#FF6B1A] transition-colors cursor-pointer"
                  >
                    SoundCloud
                  </button>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => triggerQuickSample(SAMPLE_VIDEO_URL)}
                    className="font-medium text-slate-700 dark:text-slate-300 hover:text-[#FF6B1A] transition-colors cursor-pointer"
                  >
                    MP4 HD
                  </button>
                </div>
              </form>
            </section>

            {/* On-Demand Search Results */}
            {activeSearch && (
              <section className="space-y-4 border-t border-slate-200/80 dark:border-white/[0.07] pt-6">
                <div className="flex items-center justify-between gap-4">
                  <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                    {t.sections.searchResults}: &ldquo;{activeSearch}&rdquo;
                  </h2>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveSearch('');
                      setSearchResults([]);
                      setQueryInput('');
                    }}
                    className="min-h-[38px] rounded-lg bg-slate-200/80 dark:bg-white/[0.08] px-3.5 text-xs font-semibold text-slate-800 dark:text-white hover:bg-slate-300 dark:hover:bg-white/[0.14] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {t.sections.clearSearch}
                  </button>
                </div>

                {loadingSearch ? (
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    {Array.from({ length: 4 }).map((_, i) => (
                      <div
                        key={i}
                        className="rounded-xl bg-white dark:bg-[#14171D] border border-slate-200/80 dark:border-white/[0.07] overflow-hidden"
                      >
                        <div className="aspect-video bg-slate-200 dark:bg-white/[0.06]" />
                        <div className="p-4 space-y-3">
                          <div className="h-4 w-4/5 rounded bg-slate-200 dark:bg-white/[0.06]" />
                          <div className="h-11 w-full rounded-lg bg-slate-200 dark:bg-white/[0.06]" />
                        </div>
                      </div>
                    ))}
                  </div>
                ) : searchError ? (
                  <div className="rounded-xl bg-white dark:bg-[#14171D] border border-slate-200 dark:border-white/[0.08] p-8 text-center space-y-3">
                    <p className="text-sm text-red-500">{searchError}</p>
                    <button
                      type="button"
                      onClick={() => runSearch(activeSearch)}
                      className="min-h-[44px] rounded-lg bg-[#FF6B1A] px-5 text-sm font-semibold text-white hover:bg-[#E85C10] cursor-pointer"
                    >
                      {t.actions.retry}
                    </button>
                  </div>
                ) : searchResults.length === 0 ? (
                  <div className="rounded-xl bg-white dark:bg-[#14171D] border border-slate-200 dark:border-white/[0.08] p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                    {lang === 'ar'
                      ? 'لم يتم العثور على نتائج مطابقة. جرّب كلمات أخرى أو الصق رابطاً مباشراً.'
                      : 'No matching results found. Try different keywords or paste a direct media URL.'}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                    {searchResults.map((item) => (
                      <MediaCard
                        key={item.id}
                        item={item}
                        lang={lang}
                        onPlay={handlePlayOnlineItem}
                        onDownload={openQualityForItem}
                      />
                    ))}
                  </div>
                )}
              </section>
            )}

            {/* Balanced 2-Column Studio Workspace */}
            <section className="grid grid-cols-1 gap-8 lg:grid-cols-12 border-t border-slate-200/80 dark:border-white/[0.07] pt-8">
              {/* Column 1: Recent Offline Library OR Ready Sample Streams */}
              <div className="lg:col-span-7 space-y-4">
                <div className="flex items-center justify-between gap-4">
                  <div className="space-y-0.5">
                    <h2 className="text-base font-bold text-slate-900 dark:text-white">
                      {completedTasks.length > 0 ? t.sections.recentFiles : t.sections.readyPresetsTitle}
                    </h2>
                    {completedTasks.length === 0 && (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {t.sections.readyPresetsSubtitle}
                      </p>
                    )}
                  </div>
                  {completedTasks.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('downloads')}
                      className="min-h-[38px] px-2 text-xs font-semibold text-[#FF6B1A] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {t.actions.viewAll}
                    </button>
                  )}
                </div>

                <div className="divide-y divide-slate-200/80 dark:divide-white/[0.06] rounded-xl bg-white dark:bg-[#14171D] border border-slate-200/80 dark:border-white/[0.07]">
                  {completedTasks.length > 0
                    ? completedTasks.slice(0, 4).map((task) => (
                        <div key={task.id} className="flex items-center gap-3.5 p-3.5">
                          <MediaThumb
                            src={task.thumbnail}
                            alt={task.title}
                            kind={task.format.kind}
                            durationSec={task.durationSec}
                            className="w-20 shrink-0 rounded-lg"
                          />
                          <div className="min-w-0 flex-1">
                            <h3 className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                              {task.title}
                            </h3>
                            <p className="mt-0.5 font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                              {task.format.label} · {formatBytes(task.totalBytes || task.downloadedBytes)}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => handlePlayOfflineTask(task)}
                            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg bg-[#FF6B1A]/15 text-[#FF6B1A] hover:bg-[#FF6B1A] hover:text-white transition-colors shrink-0 cursor-pointer"
                            aria-label={t.actions.play}
                          >
                            <Play className="h-4 w-4 fill-current" />
                          </button>
                        </div>
                      ))
                    : quickPresetRows.map((preset) => (
                        <div key={preset.id} className="flex items-center gap-3.5 p-3.5">
                          <MediaThumb
                            src={preset.thumb}
                            alt={preset.title}
                            kind={preset.kind}
                            className="w-20 shrink-0 rounded-lg"
                          />
                          <div className="min-w-0 flex-1">
                            <h3 className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                              {preset.title}
                            </h3>
                            <p className="mt-0.5 font-mono text-xs text-slate-500 dark:text-slate-400">
                              {preset.meta}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => triggerQuickSample(preset.url)}
                            className="flex min-h-[42px] items-center gap-1.5 rounded-lg bg-slate-100 dark:bg-white/[0.06] px-3.5 text-xs font-semibold text-slate-800 dark:text-white hover:bg-[#FF6B1A] hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <ArrowDownToLine className="h-3.5 w-3.5" />
                            <span>{t.actions.download}</span>
                          </button>
                        </div>
                      ))}
                </div>
              </div>

              {/* Column 2: Functional Studio Tools & Server Config */}
              <div className="lg:col-span-5 space-y-4">
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  {t.sections.studioSidebarTitle}
                </h2>

                <div className="divide-y divide-slate-200/80 dark:divide-white/[0.06] rounded-xl bg-white dark:bg-[#14171D] border border-slate-200/80 dark:border-white/[0.07]">
                  <button
                    type="button"
                    onClick={() => setActiveTab('converter')}
                    className="flex w-full min-h-[72px] items-center gap-3.5 p-4 text-start hover:bg-slate-50 dark:hover:bg-white/[0.03] transition-colors first:rounded-t-xl cursor-pointer"
                  >
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#FF6B1A]/15 text-[#FF6B1A]">
                      <FileAudio className="h-5 w-5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold text-slate-900 dark:text-white">
                        {t.shortcuts.converter}
                      </div>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 line-clamp-1">
                        {t.sections.converterDesc}
                      </p>
                    </div>
                    <DirChevron className="h-4 w-4 text-slate-400 shrink-0" />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setCookiesDraft(cookiesText);
                      setExternalApiDraft(externalApiUrl);
                      setCookiesModalOpen(true);
                    }}
                    className="flex w-full min-h-[72px] items-center gap-3.5 p-4 text-start hover:bg-slate-50 dark:hover:bg-white/[0.03] transition-colors cursor-pointer"
                  >
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-slate-100 dark:bg-white/[0.07] text-slate-700 dark:text-slate-200">
                      <Server className="h-5 w-5 text-[#FF6B1A]" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold text-slate-900 dark:text-white">
                        {t.actions.cookiesSettings}
                      </div>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 truncate">
                        {externalApiUrl ? t.sections.serverStatusCustom : t.sections.serverStatusDefault}
                        {cookiesText ? ` · ${t.sections.cookiesSavedTag}` : ''}
                      </p>
                    </div>
                    <DirChevron className="h-4 w-4 text-slate-400 shrink-0" />
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveTab('downloads')}
                    className="flex w-full min-h-[72px] items-center gap-3.5 p-4 text-start hover:bg-slate-50 dark:hover:bg-white/[0.03] transition-colors last:rounded-b-xl cursor-pointer"
                  >
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-slate-100 dark:bg-white/[0.07] text-slate-700 dark:text-slate-200">
                      <FolderDown className="h-5 w-5 text-[#FF6B1A]" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold text-slate-900 dark:text-white">
                        {t.shortcuts.library}
                      </div>
                      <p className="mt-0.5 font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        {completedTasks.length} {lang === 'ar' ? 'ملف محفوظ' : 'saved'} · {activeDownloadsCount}{' '}
                        {lang === 'ar' ? 'جاري' : 'active'}
                      </p>
                    </div>
                    <DirChevron className="h-4 w-4 text-slate-400 shrink-0" />
                  </button>
                </div>
              </div>
            </section>
          </>
        )}

        {activeTab === 'downloads' && (
          <DownloadsView
            lang={lang}
            tasks={tasks}
            onPlayTask={handlePlayOfflineTask}
            onExportTask={handleExportTask}
            onRemoveTask={handleRemoveTask}
            onCancelTask={handleCancelTask}
          />
        )}

        {activeTab === 'converter' && (
          <ConverterView
            lang={lang}
            onConvertedTask={(task) => setTasks((prev) => [task, ...prev])}
            onPlayTask={handlePlayOfflineTask}
          />
        )}
      </main>

      {/* Mobile Fixed Bottom Navigation Bar */}
      <nav
        className="md:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 dark:bg-[#0B0D10]/95 backdrop-blur-md border-t border-slate-200 dark:border-white/[0.08] pb-safe"
        aria-label="Mobile Navigation"
      >
        <div className="grid grid-cols-3 h-[60px] items-center">
          {(
            [
              { key: 'home', label: t.nav.home, icon: Home },
              { key: 'downloads', label: t.nav.downloads, icon: FolderDown, badge: activeDownloadsCount },
              { key: 'converter', label: t.nav.converter, icon: FileAudio },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setActiveTab(tab.key)}
                className={`relative flex min-h-[44px] flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                  active ? 'text-[#FF6B1A]' : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <div className="relative">
                  <Icon className="h-[21px] w-[21px]" />
                  {'badge' in tab && tab.badge > 0 && (
                    <span className="absolute -top-1 -end-2 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#FF6B1A] px-1 font-mono text-[10px] font-bold text-white tabular-nums">
                      {tab.badge}
                    </span>
                  )}
                </div>
                <span className="text-[10px] font-medium tracking-tight whitespace-nowrap">
                  {tab.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Quality & Format Bottom Sheet */}
      <QualitySheet
        key={`${lastAnalyzedUrl}-${sheetOpen ? 'open' : 'closed'}`}
        open={sheetOpen}
        loading={sheetLoading}
        item={sheetItem}
        errorMessage={sheetError}
        previewOnly={sheetPreviewOnly}
        needsCookies={sheetNeedsCookies}
        cookiesText={cookiesText}
        externalApiUrl={externalApiUrl}
        lang={lang}
        onClose={() => setSheetOpen(false)}
        onSelectFormat={startDownload}
        onPlay={handlePlayOnlineItem}
        onOpenConverter={() => setActiveTab('converter')}
        onSaveConfigAndRetry={(newCookies, newServer) => {
          saveConfigLocally(newCookies, newServer);
          if (lastAnalyzedUrl) {
            analyzeUrl(lastAnalyzedUrl, newCookies, newServer);
          }
        }}
      />

      {/* External Server & Cookies Settings Modal */}
      {cookiesModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
          onClick={() => setCookiesModalOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-2xl bg-white dark:bg-[#14171D] p-6 shadow-2xl border border-slate-200 dark:border-white/10 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-4 border-b border-slate-200/80 dark:border-white/[0.06] pb-3">
              <div className="flex items-center gap-2">
                <Server className="h-5 w-5 text-[#FF6B1A]" />
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  {t.actions.cookiesSettings}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setCookiesModalOpen(false)}
                className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-white/[0.08] cursor-pointer"
                aria-label={t.actions.close}
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-1.5">
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                <Server className="h-4 w-4 text-[#FF6B1A]" />
                <span>{t.sheet.externalServerTitle}</span>
              </label>
              <input
                type="url"
                value={externalApiDraft}
                onChange={(e) => setExternalApiDraft(e.target.value)}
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
                rows={5}
                value={cookiesDraft}
                onChange={(e) => setCookiesDraft(e.target.value)}
                placeholder={t.sheet.cookiesPlaceholder}
                dir="ltr"
                className="w-full rounded-lg bg-slate-50 dark:bg-[#0B0D10] border border-slate-200 dark:border-white/[0.08] p-3 font-mono text-xs text-slate-800 dark:text-slate-200 focus:border-[#FF6B1A] focus:outline-none"
              />
            </div>

            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              {t.sheet.cookiesHint}
            </p>
            <div className="flex items-center justify-end gap-2 pt-1">
              {(cookiesText || externalApiUrl) && (
                <button
                  type="button"
                  onClick={() => {
                    saveConfigLocally('', '');
                    setCookiesModalOpen(false);
                  }}
                  className="min-h-[44px] rounded-lg bg-slate-100 dark:bg-white/[0.08] px-4 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  {t.sheet.clearCookies}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  saveConfigLocally(cookiesDraft, externalApiDraft);
                  setCookiesModalOpen(false);
                }}
                className="min-h-[44px] rounded-lg bg-[#FF6B1A] px-5 text-xs font-semibold text-white hover:bg-[#E85C10] cursor-pointer"
              >
                {t.sheet.saveCookies}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Persistent Floating Mini-Player + Fullscreen Player */}
      <MediaPlayer
        item={playingItem}
        lang={lang}
        onClose={() => {
          if (activeObjectUrlRef.current) {
            URL.revokeObjectURL(activeObjectUrlRef.current);
            activeObjectUrlRef.current = null;
          }
          setPlayingItem(null);
        }}
        onRequestDownload={openQualityForItem}
      />

      {/* Non-blocking Toast Feedback */}
      {toastMsg && (
        <div className="fixed top-18 end-4 z-50 flex items-center gap-2 rounded-lg bg-slate-900 dark:bg-[#232833] px-4 py-2.5 text-xs font-medium text-white shadow-xl border border-white/10">
          <span>{toastMsg}</span>
        </div>
      )}
    </div>
  );
}
