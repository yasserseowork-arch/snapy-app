import { useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, FileAudio, Loader2, UploadCloud } from 'lucide-react';
import type { AppLanguage, DownloadTask } from '../types/media';
import { copy, formatBytes } from '../i18n/translations';
import { saveMediaBlob } from '../utils/storage';

interface ConverterViewProps {
  lang: AppLanguage;
  onConvertedTask: (task: DownloadTask) => void;
  onPlayTask: (task: DownloadTask) => void;
}

export function ConverterView({ lang, onConvertedTask, onPlayTask }: ConverterViewProps) {
  const t = copy[lang];
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [format, setFormat] = useState<'mp3' | 'm4a' | 'wav'>('mp3');
  const [bitrate, setBitrate] = useState<'128k' | '192k' | '320k'>('192k');
  const [converting, setConverting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [lastTask, setLastTask] = useState<DownloadTask | null>(null);

  const handleFilePick = (file: File | undefined) => {
    if (!file) return;
    setSelectedFile(file);
    setError(null);
    setLastTask(null);
    setProgress(0);
  };

  const handleConvert = async () => {
    if (!selectedFile || converting) return;
    setConverting(true);
    setError(null);
    setProgress(15);

    try {
      const formData = new FormData();
      formData.append('file', selectedFile);
      formData.append('format', format);
      formData.append('bitrate', bitrate);

      const response = await fetch('/api/convert-local', {
        method: 'POST',
        body: formData,
      });

      if (!response.ok) {
        const errData = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(errData.error || 'فشل تحويل الملف');
      }

      setProgress(70);
      const blob = await response.blob();
      setProgress(95);

      const baseName = selectedFile.name.replace(/\.[^.]+$/, '') || 'audio';
      const outputName = `${baseName}.${format}`;
      const taskId = `conv-${Date.now()}`;

      await saveMediaBlob(taskId, blob);

      const completedTask: DownloadTask = {
        id: taskId,
        mediaId: taskId,
        title: baseName,
        author: 'SnapPure Studio',
        thumbnail: '/src/assets/images/category_music_cover_1797498572686.jpg',
        durationSec: 0,
        format: {
          id: `${format}-${bitrate}`,
          label: `${format.toUpperCase()} ${format === 'wav' ? 'PCM' : bitrate.toUpperCase()}`,
          subLabel: 'محول محلي',
          kind: 'audio',
          format: format === 'wav' ? 'mp3' : format,
          quality: bitrate,
        },
        status: 'completed',
        progress: 100,
        downloadedBytes: blob.size,
        totalBytes: blob.size,
        createdAt: Date.now(),
        mimeType: blob.type || 'audio/mpeg',
        fileName: outputName,
      };

      onConvertedTask(completedTask);
      setLastTask(completedTask);
      setProgress(100);

      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = outputName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(objUrl), 4000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'حدث خطأ أثناء التحويل');
    } finally {
      setConverting(false);
    }
  };

  return (
    <section className="mx-auto max-w-3xl space-y-6">
      <div className="space-y-1.5 border-b border-slate-200/80 dark:border-white/[0.07] pb-4">
        <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
          {t.converter.title}
        </h2>
        <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
          {t.converter.subtitle}
        </p>
      </div>

      <div className="rounded-xl bg-white dark:bg-[#14171D] border border-slate-200/80 dark:border-white/[0.07] p-5 md:p-6 space-y-6">
        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            handleFilePick(e.dataTransfer.files?.[0]);
          }}
          onClick={() => fileInputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          className="flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 dark:border-white/15 bg-slate-50/70 dark:bg-[#0B0D10]/60 px-6 py-10 text-center hover:border-[#FF6B1A] transition-colors"
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="video/*,audio/*"
            className="hidden"
            onChange={(e) => handleFilePick(e.target.files?.[0])}
          />
          <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-[#FF6B1A]/15 text-[#FF6B1A] mb-3">
            {selectedFile ? <FileAudio className="h-5 w-5" /> : <UploadCloud className="h-5 w-5" />}
          </div>
          {selectedFile ? (
            <div className="space-y-1">
              <p className="text-sm font-semibold text-slate-900 dark:text-white">
                {selectedFile.name}
              </p>
              <p className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {formatBytes(selectedFile.size)}
              </p>
            </div>
          ) : (
            <div className="space-y-1">
              <p className="text-sm font-semibold text-slate-900 dark:text-white">
                {t.converter.dropTitle}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">{t.converter.dropHint}</p>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <span className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
              {t.converter.outputFormat}
            </span>
            <div className="grid grid-cols-3 gap-1 rounded-lg bg-slate-100 dark:bg-[#0B0D10] p-1">
              {(['mp3', 'm4a', 'wav'] as const).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => setFormat(fmt)}
                  className={`min-h-[42px] rounded-md font-mono text-xs font-semibold uppercase transition-colors cursor-pointer ${
                    format === fmt
                      ? 'bg-white dark:bg-[#232833] text-[#FF6B1A] shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {fmt}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <span className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
              {t.converter.bitrate}
            </span>
            <div className="grid grid-cols-3 gap-1 rounded-lg bg-slate-100 dark:bg-[#0B0D10] p-1">
              {(['128k', '192k', '320k'] as const).map((rate) => (
                <button
                  key={rate}
                  type="button"
                  disabled={format === 'wav'}
                  onClick={() => setBitrate(rate)}
                  className={`min-h-[42px] rounded-md font-mono text-xs font-semibold uppercase transition-colors cursor-pointer disabled:opacity-40 ${
                    bitrate === rate && format !== 'wav'
                      ? 'bg-white dark:bg-[#232833] text-[#FF6B1A] shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {rate}
                </button>
              ))}
            </div>
          </div>
        </div>

        {converting && (
          <div className="space-y-2">
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-white/[0.08]">
              <div
                className="h-full rounded-full bg-[#FF6B1A] transition-all duration-200"
                style={{ width: `${progress}%` }}
              />
            </div>
            <div className="flex items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin text-[#FF6B1A]" />
              <span>{t.converter.converting}</span>
            </div>
          </div>
        )}

        {error && (
          <div className="flex items-center gap-2.5 rounded-lg bg-red-500/10 px-3.5 py-3 text-sm text-red-600 dark:text-red-400">
            <AlertCircle className="h-5 w-5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {lastTask && (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-lg bg-emerald-500/10 p-4 text-sm text-emerald-700 dark:text-emerald-300">
            <div className="flex items-center gap-2.5">
              <CheckCircle2 className="h-5 w-5 shrink-0" />
              <span>{t.converter.successMsg}</span>
            </div>
            <button
              type="button"
              onClick={() => onPlayTask(lastTask)}
              className="min-h-[40px] rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {t.actions.play}
            </button>
          </div>
        )}

        <button
          type="button"
          disabled={!selectedFile || converting}
          onClick={handleConvert}
          className="w-full min-h-[48px] rounded-lg bg-[#FF6B1A] px-6 py-3 text-sm font-semibold text-white hover:bg-[#E85C10] disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer"
        >
          {converting ? t.converter.converting : t.converter.convertBtn}
        </button>
      </div>
    </section>
  );
}
