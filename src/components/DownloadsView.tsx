import { useState } from 'react';
import {
  AlertCircle,
  ArrowDownToLine,
  FolderOpen,
  HardDriveDownload,
  Loader2,
  Play,
  Trash2,
  X,
} from 'lucide-react';
import type { AppLanguage, DownloadTask } from '../types/media';
import { copy, formatBytes, formatDuration } from '../i18n/translations';
import { MediaThumb } from './MediaThumb';

interface DownloadsViewProps {
  lang: AppLanguage;
  tasks: DownloadTask[];
  onPlayTask: (task: DownloadTask) => void;
  onExportTask: (task: DownloadTask) => void;
  onRemoveTask: (taskId: string) => void;
  onCancelTask: (taskId: string) => void;
}

export function DownloadsView({
  lang,
  tasks,
  onPlayTask,
  onExportTask,
  onRemoveTask,
  onCancelTask,
}: DownloadsViewProps) {
  const t = copy[lang];
  const [subTab, setSubTab] = useState<'library' | 'active'>('library');
  const [kindFilter, setKindFilter] = useState<'all' | 'video' | 'audio'>('all');

  const activeTasks = tasks.filter(
    (task) => task.status === 'queued' || task.status === 'downloading' || task.status === 'converting' || task.status === 'error'
  );
  const completedTasks = tasks.filter((task) => task.status === 'completed');

  const filteredCompleted = completedTasks.filter((task) =>
    kindFilter === 'all' ? true : task.format.kind === kindFilter
  );

  const displayedTab = activeTasks.length > 0 && completedTasks.length === 0 ? 'active' : subTab;

  return (
    <section className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between border-b border-slate-200/80 dark:border-white/[0.07] pb-4">
        <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
          {t.downloads.title}
        </h2>

        <div className="inline-flex rounded-lg bg-slate-200/75 dark:bg-[#14171D] p-1 self-start">
          <button
            type="button"
            onClick={() => setSubTab('library')}
            className={`min-h-[40px] rounded-md px-4 py-1.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              displayedTab === 'library'
                ? 'bg-white dark:bg-[#232833] text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {t.downloads.libraryTab} ({completedTasks.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('active')}
            className={`min-h-[40px] rounded-md px-4 py-1.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              displayedTab === 'active'
                ? 'bg-white dark:bg-[#232833] text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {t.downloads.activeTab} ({activeTasks.length})
          </button>
        </div>
      </div>

      {displayedTab === 'active' ? (
        activeTasks.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 dark:border-white/10 py-16 px-4 text-center">
            <ArrowDownToLine className="h-9 w-9 text-slate-400 mb-3" />
            <p className="text-sm text-slate-500 dark:text-slate-400">{t.downloads.emptyActive}</p>
          </div>
        ) : (
          <div className="divide-y divide-slate-200/80 dark:divide-white/[0.06] rounded-xl bg-white dark:bg-[#14171D] border border-slate-200/80 dark:border-white/[0.07]">
            {activeTasks.map((task) => (
              <div key={task.id} className="flex flex-col gap-3 p-4">
                <div className="flex items-center gap-3.5">
                  <MediaThumb
                    src={task.thumbnail}
                    alt={task.title}
                    kind={task.format.kind}
                    durationSec={task.durationSec}
                    className="w-24 shrink-0 rounded-lg"
                  />
                  <div className="min-w-0 flex-1">
                    <h3 className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                      {task.title}
                    </h3>
                    <div className="mt-1 flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-mono">{task.format.label}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {task.status === 'converting'
                          ? t.downloads.preparing
                          : task.status === 'error'
                            ? t.downloads.failed
                            : t.downloads.downloading}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      task.status === 'error' ? onRemoveTask(task.id) : onCancelTask(task.id)
                    }
                    className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
                    aria-label={t.actions.cancel}
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>

                {task.status === 'error' ? (
                  <div className="flex items-center gap-2 text-xs text-red-500 dark:text-red-400">
                    <AlertCircle className="h-4 w-4 shrink-0" />
                    <span>{task.errorMessage || t.downloads.failed}</span>
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-white/[0.08]">
                      <div
                        className="h-full rounded-full bg-[#FF6B1A] transition-all duration-150"
                        style={{ width: `${Math.max(6, task.progress)}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      <span className="inline-flex items-center gap-1.5">
                        {task.status === 'converting' && <Loader2 className="h-3 w-3 animate-spin text-[#FF6B1A]" />}
                        {task.totalBytes > 0
                          ? `${formatBytes(task.downloadedBytes)} / ${formatBytes(task.totalBytes)}`
                          : task.downloadedBytes > 0
                            ? formatBytes(task.downloadedBytes)
                            : '...'}
                      </span>
                      <span>{task.progress}%</span>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )
      ) : (
        <div className="space-y-4">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-200/75 dark:bg-[#14171D] w-fit">
            {(['all', 'video', 'audio'] as const).map((filterKey) => (
              <button
                key={filterKey}
                type="button"
                onClick={() => setKindFilter(filterKey)}
                className={`min-h-[38px] rounded-md px-3.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  kindFilter === filterKey
                    ? 'bg-white dark:bg-[#232833] text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {filterKey === 'all'
                  ? t.downloads.allFilter
                  : filterKey === 'video'
                    ? t.downloads.videoFilter
                    : t.downloads.audioFilter}
              </button>
            ))}
          </div>

          {filteredCompleted.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 dark:border-white/10 py-16 px-4 text-center">
              <FolderOpen className="h-9 w-9 text-slate-400 mb-3" />
              <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md">
                {t.downloads.emptyLibrary}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-200/80 dark:divide-white/[0.06] rounded-xl bg-white dark:bg-[#14171D] border border-slate-200/80 dark:border-white/[0.07]">
              {filteredCompleted.map((task) => (
                <div key={task.id} className="flex items-center gap-3.5 p-3.5">
                  <button
                    type="button"
                    onClick={() => onPlayTask(task)}
                    className="relative w-24 shrink-0 overflow-hidden rounded-lg focus-visible:outline-2 focus-visible:outline-[#FF6B1A] cursor-pointer"
                    aria-label={`${t.actions.play}: ${task.title}`}
                  >
                    <MediaThumb
                      src={task.thumbnail}
                      alt={task.title}
                      kind={task.format.kind}
                      durationSec={task.durationSec}
                    />
                  </button>

                  <div className="min-w-0 flex-1">
                    <h3 className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                      {task.title}
                    </h3>
                    <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-mono font-medium text-[#FF6B1A]">{task.format.label}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {formatBytes(task.totalBytes || task.downloadedBytes)}
                      </span>
                      {task.durationSec > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">{formatDuration(task.durationSec)}</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className="text-emerald-600 dark:text-emerald-400">{t.downloads.offlineSaved}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => onPlayTask(task)}
                      className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg bg-[#FF6B1A]/15 text-[#FF6B1A] hover:bg-[#FF6B1A] hover:text-white transition-colors cursor-pointer"
                      aria-label={t.actions.play}
                    >
                      <Play className="h-4 w-4 fill-current" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onExportTask(task)}
                      className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
                      aria-label={t.actions.saveToDevice}
                      title={t.actions.saveToDevice}
                    >
                      <HardDriveDownload className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemoveTask(task.id)}
                      className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-500/10 transition-colors cursor-pointer"
                      aria-label={t.actions.delete}
                      title={t.actions.delete}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
