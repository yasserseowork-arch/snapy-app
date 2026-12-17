import { useState } from 'react';
import { Download, WifiOff, X } from 'lucide-react';
import type { AppLanguage } from '../types/media';
import { copy } from '../i18n/translations';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

interface PWAInstallButtonProps {
  lang: AppLanguage;
}

export function PWAInstallButton({ lang }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const t = copy[lang];

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className="flex min-h-[40px] items-center gap-2 rounded-xl bg-[#FF6B1A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#E85C10] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Download className="h-4 w-4 shrink-0" />
        <span>{t.actions.installApp}</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="flex min-h-[40px] items-center gap-2 rounded-xl border border-slate-300 dark:border-white/15 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.08] whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="h-4 w-4 shrink-0" />
          <span>{t.actions.installIos}</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
            <div className="w-full max-w-sm rounded-3xl bg-white dark:bg-[#16191F] p-6 shadow-2xl border border-slate-200 dark:border-white/10 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-slate-900 dark:text-white">{t.iosGuideTitle}</h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-white/[0.08]"
                  aria-label={t.actions.close}
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <div className="space-y-2 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                <p>{t.iosGuideStep1}</p>
                <p>{t.iosGuideStep2}</p>
              </div>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="w-full min-h-[44px] rounded-xl bg-[#FF6B1A] py-2.5 text-sm font-semibold text-white hover:bg-[#E85C10]"
              >
                {t.actions.close}
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}

export function OfflineNotice({ lang }: { lang: AppLanguage }) {
  const isOnline = useOnlineStatus();
  const t = copy[lang];

  if (isOnline) return null;

  return (
    <div className="mx-auto max-w-7xl px-4 pt-3">
      <div className="flex items-center gap-2.5 rounded-xl bg-amber-500/15 border border-amber-500/25 px-4 py-2.5 text-xs font-medium text-amber-700 dark:text-amber-300">
        <WifiOff className="h-4 w-4 shrink-0" />
        <span>{t.offlineBanner}</span>
      </div>
    </div>
  );
}
