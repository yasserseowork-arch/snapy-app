import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import multer from 'multer';
import { createServer as createViteServer } from 'vite';
import type { AnalyzeResponse, FormatOption, MediaCategory, MediaItem } from './src/types/media.ts';

const execFileAsync = promisify(execFile);

const PORT = Number(process.env.PORT) || 3000;
const ROOT_DIR = process.cwd();
const TMP_DIR = path.join(os.tmpdir(), 'snappure-media-tmp');
const BIN_DIR = path.join(os.tmpdir(), 'snappure-bin');
const MAX_REMOTE_BYTES = 250 * 1024 * 1024;
const MAX_HTML_BYTES = 1.5 * 1024 * 1024;
const MAX_COOKIES_CHARS = 200 * 1024;
const YTDLP_STALE_MS = Math.max(1, Number(process.env.YTDLP_MAX_AGE_HOURS) || 72) * 60 * 60 * 1000;
const PROVISION_RETRY_COOLDOWN_MS = 10 * 60 * 1000;
const FFMPEG_STATIC_TAG = 'b6.0';

fs.mkdirSync(TMP_DIR, { recursive: true });
fs.mkdirSync(BIN_DIR, { recursive: true });

// ---------------------------------------------------------------------------
// Self-provisioning toolchain: yt-dlp (universal extractor for YouTube and
// 1000+ other sites) plus ffmpeg (needed to merge streams and extract audio).
// Both are resolved at runtime so the app runs on any server, anywhere:
// system binaries -> GitHub release assets -> registry fallbacks (PyPI/npm).
// ---------------------------------------------------------------------------

interface ToolRuntime {
  cmd: string;
  prefixArgs: string[];
  source: string;
  installedAt: number;
  env?: Record<string, string>;
}

const YTDLP_META_PATH = path.join(BIN_DIR, 'ytdlp-meta.json');

let ytdlpRuntime: ToolRuntime | null = null;
let ytdlpProvisionPromise: Promise<ToolRuntime | null> | null = null;
let ytdlpProvisionFailedAt = 0;
let ytdlpRefreshScheduled = false;

let ffmpegRuntime: { path: string; source: string } | null = null;
let ffmpegProvisionPromise: Promise<{ path: string; source: string } | null> | null = null;
let ffmpegProvisionFailedAt = 0;

async function fetchBinaryToTemp(url: string, timeoutMs = 120000): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; SnapPure/1.0)' },
    });
    if (!res.ok || !res.body) {
      throw new Error(`تعذر تنزيل الملف (${res.status})`);
    }

    const tmpPath = path.join(BIN_DIR, `dl-${crypto.randomUUID()}.tmp`);
    const reader = res.body.getReader();
    const writer = fs.createWriteStream(tmpPath);
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!writer.write(value)) {
          await new Promise<void>((resolve) => writer.once('drain', resolve));
        }
      }
      await new Promise<void>((resolve, reject) => {
        writer.end(() => resolve());
        writer.on('error', reject);
      });
    } catch (err) {
      writer.destroy();
      await fsp.unlink(tmpPath).catch(() => {});
      throw err;
    }
    return tmpPath;
  } finally {
    clearTimeout(timer);
  }
}

async function moveFileIntoPlace(srcPath: string, destPath: string): Promise<void> {
  try {
    await fsp.rename(srcPath, destPath);
  } catch {
    await fsp.unlink(destPath).catch(() => {});
    await fsp.rename(srcPath, destPath);
  }
}

async function runToolCheck(cmd: string, args: string[], extraEnv?: Record<string, string>): Promise<boolean> {
  try {
    await execFileAsync(cmd, args, {
      timeout: 30000,
      env: extraEnv ? { ...process.env, ...extraEnv } : process.env,
    });
    return true;
  } catch {
    return false;
  }
}

function ytDlpStandaloneAsset(): string | null {
  if (process.platform === 'linux') return process.arch === 'arm64' ? 'yt-dlp_linux_arm64' : 'yt-dlp_linux';
  if (process.platform === 'darwin') return process.arch === 'arm64' ? 'yt-dlp_macos_arm64' : 'yt-dlp_macos';
  if (process.platform === 'win32') return 'yt-dlp.exe';
  return null;
}

function ffmpegStaticAsset(): string | null {
  if (process.platform === 'linux') return process.arch === 'arm64' ? 'ffmpeg-linux-arm64' : 'ffmpeg-linux-x64';
  if (process.platform === 'darwin') return process.arch === 'arm64' ? 'ffmpeg-darwin-arm64' : 'ffmpeg-darwin-x64';
  if (process.platform === 'win32') return 'ffmpeg-win32-x64.exe';
  return null;
}

function ffmpegNpmPlatform(): string | null {
  if (process.platform === 'linux') return process.arch === 'arm64' ? 'linux-arm64' : 'linux-x64';
  if (process.platform === 'darwin') return process.arch === 'arm64' ? 'darwin-arm64' : 'darwin-x64';
  if (process.platform === 'win32') return 'win32-x64';
  return null;
}

async function readYtDlpMeta(): Promise<ToolRuntime | null> {
  try {
    const raw = await fsp.readFile(YTDLP_META_PATH, 'utf8');
    const meta = JSON.parse(raw) as ToolRuntime;
    if (!meta || typeof meta.cmd !== 'string') return null;
    const pythonPath = meta.env?.PYTHONPATH;
    if (pythonPath) {
      if (!fs.existsSync(path.join(pythonPath, 'yt_dlp'))) return null;
    } else if (!fs.existsSync(meta.cmd)) {
      return null;
    }
    if (!Array.isArray(meta.prefixArgs)) meta.prefixArgs = [];
    if (typeof meta.installedAt !== 'number') meta.installedAt = Date.now();
    return meta;
  } catch {
    return null;
  }
}

async function writeYtDlpMeta(runtime: ToolRuntime): Promise<void> {
  await fsp.writeFile(YTDLP_META_PATH, JSON.stringify(runtime), 'utf8');
}

async function provisionYtDlp(): Promise<ToolRuntime | null> {
  // Drop the legacy file written by older versions of this server.
  await fsp.unlink(path.join(BIN_DIR, 'yt-dlp')).catch(() => {});

  const envPath = process.env.YTDLP_PATH?.trim();
  if (envPath && fs.existsSync(envPath)) {
    return { cmd: envPath, prefixArgs: [], source: 'env', installedAt: Date.now() };
  }

  // 1) Platform-specific standalone binary from GitHub releases (no Python needed).
  const asset = ytDlpStandaloneAsset();
  if (asset) {
    try {
      const tmpPath = await fetchBinaryToTemp(`https://github.com/yt-dlp/yt-dlp/releases/latest/download/${asset}`);
      const destPath = path.join(BIN_DIR, asset.endsWith('.exe') ? 'yt-dlp.exe' : 'yt-dlp-standalone');
      await fsp.chmod(tmpPath, 0o755).catch(() => {});
      await moveFileIntoPlace(tmpPath, destPath);
      if (await runToolCheck(destPath, ['--version'])) {
        return { cmd: destPath, prefixArgs: [], source: 'standalone', installedAt: Date.now() };
      }
    } catch {
      // Fall through to the next source.
    }
  }

  // 2) Universal zipapp straight from GitHub releases (runs with python3).
  try {
    const tmpPath = await fetchBinaryToTemp('https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp');
    const destPath = path.join(BIN_DIR, 'yt-dlp-zipapp');
    await fsp.chmod(tmpPath, 0o755).catch(() => {});
    await moveFileIntoPlace(tmpPath, destPath);
    if (await runToolCheck(destPath, ['--version'])) {
      return { cmd: destPath, prefixArgs: [], source: 'zipapp', installedAt: Date.now() };
    }
    if (await runToolCheck('python3', [destPath, '--version'])) {
      return { cmd: 'python3', prefixArgs: [destPath], source: 'zipapp-python', installedAt: Date.now() };
    }
  } catch {
    // Fall through to PyPI.
  }

  // 3) Official PyPI wheel — keeps working even where GitHub assets are blocked.
  try {
    const metaRes = await fetch('https://pypi.org/pypi/yt-dlp/json', { signal: AbortSignal.timeout(15000) });
    if (!metaRes.ok) throw new Error('pypi unavailable');
    const metaJson = (await metaRes.json()) as { urls?: Array<{ packagetype?: string; url?: string }> };
    const wheelUrl = metaJson.urls?.find((u) => u.packagetype === 'bdist_wheel')?.url;
    if (!wheelUrl) throw new Error('wheel not found');

    const tmpPath = await fetchBinaryToTemp(wheelUrl);
    const pkgDir = path.join(BIN_DIR, `ytpkg-${crypto.randomUUID()}`);
    await fsp.mkdir(pkgDir, { recursive: true });
    await execFileAsync('python3', ['-m', 'zipfile', '-e', tmpPath, pkgDir], { timeout: 60000 });
    await fsp.unlink(tmpPath).catch(() => {});

    if (await runToolCheck('python3', ['-m', 'yt_dlp', '--version'], { PYTHONPATH: pkgDir })) {
      const entries = await fsp.readdir(BIN_DIR).catch(() => [] as string[]);
      await Promise.all(
        entries
          .filter((entry) => entry.startsWith('ytpkg-') && path.join(BIN_DIR, entry) !== pkgDir)
          .map((entry) => fsp.rm(path.join(BIN_DIR, entry), { recursive: true, force: true }).catch(() => {}))
      );
      return {
        cmd: 'python3',
        prefixArgs: ['-m', 'yt_dlp'],
        env: { PYTHONPATH: pkgDir },
        source: 'pypi',
        installedAt: Date.now(),
      };
    }
    await fsp.rm(pkgDir, { recursive: true, force: true }).catch(() => {});
  } catch {
    // All sources failed — caller applies a cooldown before retrying.
  }

  return null;
}

function scheduleYtDlpRefreshIfNeeded(): void {
  const current = ytdlpRuntime;
  if (!current || ytdlpRefreshScheduled) return;
  if (Date.now() - current.installedAt < YTDLP_STALE_MS) return;

  ytdlpRefreshScheduled = true;
  void (async () => {
    try {
      const fresh = await provisionYtDlp();
      if (fresh) {
        ytdlpRuntime = fresh;
        await writeYtDlpMeta(fresh).catch(() => {});
      } else {
        ytdlpProvisionFailedAt = Date.now();
      }
    } catch {
      ytdlpProvisionFailedAt = Date.now();
    } finally {
      ytdlpRefreshScheduled = false;
    }
  })();
}

async function ensureYtDlpRuntime(): Promise<ToolRuntime | null> {
  if (ytdlpRuntime) {
    scheduleYtDlpRefreshIfNeeded();
    return ytdlpRuntime;
  }
  if (ytdlpProvisionPromise) return ytdlpProvisionPromise;
  if (Date.now() - ytdlpProvisionFailedAt < PROVISION_RETRY_COOLDOWN_MS) return null;

  ytdlpProvisionPromise = (async () => {
    try {
      const meta = await readYtDlpMeta();
      if (meta) {
        ytdlpRuntime = meta;
        scheduleYtDlpRefreshIfNeeded();
        return meta;
      }
      const fresh = await provisionYtDlp();
      if (fresh) {
        ytdlpRuntime = fresh;
        await writeYtDlpMeta(fresh).catch(() => {});
      } else {
        ytdlpProvisionFailedAt = Date.now();
      }
      return fresh;
    } catch {
      ytdlpProvisionFailedAt = Date.now();
      return null;
    }
  })().finally(() => {
    ytdlpProvisionPromise = null;
  });

  return ytdlpProvisionPromise;
}

async function ensureFfmpeg(): Promise<{ path: string; source: string } | null> {
  if (ffmpegRuntime) return ffmpegRuntime;
  if (ffmpegProvisionPromise) return ffmpegProvisionPromise;
  if (Date.now() - ffmpegProvisionFailedAt < PROVISION_RETRY_COOLDOWN_MS) return null;

  ffmpegProvisionPromise = (async () => {
    try {
      const envPath = process.env.FFMPEG_PATH?.trim();
      if (envPath && fs.existsSync(envPath) && (await runToolCheck(envPath, ['-version']))) {
        return (ffmpegRuntime = { path: envPath, source: 'env' });
      }

      // System installation (fast path on most hosting images).
      if (await runToolCheck('ffmpeg', ['-version'])) {
        return (ffmpegRuntime = { path: 'ffmpeg', source: 'system' });
      }

      // Static build from GitHub releases — single binary, no extraction needed.
      const asset = ffmpegStaticAsset();
      if (asset) {
        try {
          const tmpPath = await fetchBinaryToTemp(
            `https://github.com/eugeneware/ffmpeg-static/releases/download/${FFMPEG_STATIC_TAG}/${asset}`
          );
          const destPath = path.join(BIN_DIR, asset.endsWith('.exe') ? 'ffmpeg.exe' : 'ffmpeg-static');
          await fsp.chmod(tmpPath, 0o755).catch(() => {});
          await moveFileIntoPlace(tmpPath, destPath);
          if (await runToolCheck(destPath, ['-version'])) {
            return (ffmpegRuntime = { path: destPath, source: 'static' });
          }
        } catch {
          // Fall through to the npm registry fallback.
        }
      }

      // npm fallback: @ffmpeg-installer ships the real binaries inside its tarballs.
      const npmPlatform = ffmpegNpmPlatform();
      if (npmPlatform) {
        try {
          const metaRes = await fetch(`https://registry.npmjs.org/@ffmpeg-installer/${npmPlatform}/latest`, {
            signal: AbortSignal.timeout(15000),
          });
          if (metaRes.ok) {
            const pkgMeta = (await metaRes.json()) as { dist?: { tarball?: string } };
            const tarballUrl = pkgMeta.dist?.tarball;
            if (tarballUrl) {
              const tmpPath = await fetchBinaryToTemp(tarballUrl);
              const extractDir = path.join(BIN_DIR, `ffpkg-${crypto.randomUUID()}`);
              await fsp.mkdir(extractDir, { recursive: true });
              await execFileAsync('tar', ['-xzf', tmpPath, '-C', extractDir], { timeout: 60000 });
              await fsp.unlink(tmpPath).catch(() => {});

              const binName = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
              const candidate = path.join(extractDir, 'package', binName);
              if (fs.existsSync(candidate)) {
                await fsp.chmod(candidate, 0o755).catch(() => {});
                if (await runToolCheck(candidate, ['-version'])) {
                  const destPath = path.join(BIN_DIR, binName);
                  await moveFileIntoPlace(candidate, destPath);
                  await fsp.rm(extractDir, { recursive: true, force: true }).catch(() => {});
                  return (ffmpegRuntime = { path: destPath, source: 'npm' });
                }
              }
              await fsp.rm(extractDir, { recursive: true, force: true }).catch(() => {});
            }
          }
        } catch {
          // All sources failed — caller applies a cooldown before retrying.
        }
      }
    } catch {
      // Unexpected provisioning error.
    }
    ffmpegProvisionFailedAt = Date.now();
    return null;
  })().finally(() => {
    ffmpegProvisionPromise = null;
  });

  return ffmpegProvisionPromise;
}

function safeTempPath(ext: string): string {
  const safeExt = ext.replace(/[^a-zA-Z0-9.]/g, '').slice(0, 12);
  const fileName = `${crypto.randomUUID()}${safeExt.startsWith('.') ? safeExt : safeExt ? `.${safeExt}` : ''}`;
  const resolved = path.resolve(TMP_DIR, fileName);
  if (!resolved.startsWith(TMP_DIR + path.sep)) {
    throw new Error('Invalid temporary file path');
  }
  return resolved;
}

async function writeTempCookies(cookiesText?: string): Promise<string | undefined> {
  if (!cookiesText || typeof cookiesText !== 'string') return undefined;
  const trimmed = cookiesText.trim();
  if (!trimmed || trimmed.length > MAX_COOKIES_CHARS) return undefined;
  const cookieFile = safeTempPath('.cookies.txt');
  await fsp.writeFile(cookieFile, trimmed, { encoding: 'utf8', mode: 0o600 });
  return cookieFile;
}

async function cleanupFiles(...paths: Array<string | undefined>): Promise<void> {
  for (const p of paths) {
    if (!p) continue;
    try {
      const resolved = path.resolve(p);
      if (resolved.startsWith(TMP_DIR + path.sep)) {
        await fsp.unlink(resolved);
      }
    } catch {
      // Ignore missing temp files
    }
  }
}

function isPrivateOrReservedIp(ip: string): boolean {
  if (!net.isIP(ip)) return true;
  const normalized = ip.toLowerCase().startsWith('::ffff:') ? ip.slice(7) : ip.toLowerCase();

  if (net.isIPv4(normalized)) {
    const parts = normalized.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }

  if (normalized === '::1' || normalized === '::') return true;
  if (normalized.startsWith('fe80:') || normalized.startsWith('fc') || normalized.startsWith('fd') || normalized.startsWith('ff')) {
    return true;
  }
  return false;
}

async function validateExternalUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('الرابط غير صالح');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('يُسمح فقط بروابط HTTP أو HTTPS');
  }
  if (parsed.username || parsed.password) {
    throw new Error('الروابط التي تحتوي على بيانات اعتماد غير مسموحة');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new Error('هذا النطاق غير مسموح به');
  }

  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error('عناوين الشبكة المحلية أو الخاصة محظورة');
    }
    return parsed;
  }

  let addresses: Array<{ address: string }>;
  try {
    addresses = await dns.lookup(host, { all: true });
  } catch {
    throw new Error('تعذر الوصول إلى النطاق المطلوب');
  }

  if (!addresses.length || addresses.some((entry) => isPrivateOrReservedIp(entry.address))) {
    throw new Error('الوجهة المحللة غير مسموح بها');
  }

  return parsed;
}

async function safeFetch(
  rawUrl: string,
  init: RequestInit & { timeoutMs?: number } = {},
  maxRedirects = 3
): Promise<{ response: globalThis.Response; finalUrl: string }> {
  let currentUrl = (await validateExternalUrl(rawUrl)).toString();

  for (let i = 0; i <= maxRedirects; i += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? 15000);
    try {
      const response = await fetch(currentUrl, {
        ...init,
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          ...(init.headers || {}),
        },
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location || i === maxRedirects) {
          throw new Error('عدد التحويلات تجاوز الحد المسموح');
        }
        const nextUrl = new URL(location, currentUrl).toString();
        currentUrl = (await validateExternalUrl(nextUrl)).toString();
        continue;
      }

      return { response, finalUrl: currentUrl };
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error('فشل الاتصال بالرابط');
}

function sanitizeDownloadName(rawTitle: string, ext: string): string {
  const cleanBase = rawTitle
    .replace(/[\\/:*?"<>|\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  const base = cleanBase || 'snappure-media';
  return `${base}.${ext}`;
}

function buildFormats(
  kind: 'video' | 'audio',
  baseSizeMB = 8,
  engine: 'direct' | 'ytdlp' | 'cobalt' = 'direct',
  availableHeights?: number[]
): FormatOption[] {
  const audioList: FormatOption[] = [
    {
      id: 'mp3-128',
      label: 'MP3 128K',
      subLabel: 'صوت سريع · حجم خفيف',
      kind: 'audio',
      format: 'mp3',
      quality: '128k',
      estimatedSizeMB: Math.max(1.2, Number((baseSizeMB * (kind === 'audio' ? 0.45 : 0.14)).toFixed(1))),
      engine,
    },
    {
      id: 'mp3-320',
      label: 'MP3 320K',
      subLabel: 'جودة استوديو فائقة',
      kind: 'audio',
      format: 'mp3',
      quality: '320k',
      estimatedSizeMB: Math.max(2.4, Number((baseSizeMB * (kind === 'audio' ? 0.95 : 0.25)).toFixed(1))),
      engine,
    },
    {
      id: 'm4a-192',
      label: 'M4A AAC',
      subLabel: 'مناسب للهواتف والبودكاست',
      kind: 'audio',
      format: 'm4a',
      quality: '192k',
      estimatedSizeMB: Math.max(1.6, Number((baseSizeMB * (kind === 'audio' ? 0.65 : 0.18)).toFixed(1))),
      engine,
    },
  ];

  if (kind === 'audio') {
    return audioList;
  }

  const heights = availableHeights && availableHeights.length > 0 ? availableHeights : [360, 480, 720, 1080];
  const videoList: FormatOption[] = [];

  if (heights.some((h) => h <= 360) || !availableHeights) {
    videoList.push({
      id: 'mp4-360',
      label: '360P MP4',
      subLabel: 'توفير البيانات',
      kind: 'video',
      format: 'mp4',
      quality: '360p',
      estimatedSizeMB: Math.max(3.5, Number((baseSizeMB * 0.4).toFixed(1))),
      engine,
    });
  }
  if (heights.some((h) => h >= 480) || !availableHeights) {
    videoList.push({
      id: 'mp4-480',
      label: '480P SD',
      subLabel: 'جودة متوسطة متوازنة',
      kind: 'video',
      format: 'mp4',
      quality: '480p',
      estimatedSizeMB: Math.max(5.5, Number((baseSizeMB * 0.65).toFixed(1))),
      engine,
    });
  }
  if (heights.some((h) => h >= 720) || !availableHeights) {
    videoList.push({
      id: 'mp4-720',
      label: '720P HD',
      subLabel: 'عالية الوضوح',
      kind: 'video',
      format: 'mp4',
      quality: '720p',
      estimatedSizeMB: Math.max(9.0, Number((baseSizeMB * 1.0).toFixed(1))),
      engine,
    });
  }
  videoList.push({
    id: 'mp4-1080',
    label: heights.some((h) => h >= 1080) ? '1080P Full HD' : 'أعلى جودة متاحة',
    subLabel: 'أفضل دقة فيديو وصوت متوفرة',
    kind: 'video',
    format: 'mp4',
    quality: engine === 'direct' ? 'original' : '1080p',
    estimatedSizeMB: Math.max(12.0, Number((baseSizeMB * 1.35).toFixed(1))),
    engine,
  });

  return [...audioList, ...videoList];
}

// External TikTok Service (tikwm.com)
async function analyzeTikTok(url: string): Promise<MediaItem | null> {
  const host = new URL(url).hostname.toLowerCase();
  if (!host.includes('tiktok.com')) return null;

  try {
    const endpoint = `https://www.tikwm.com/api/?url=${encodeURIComponent(url)}&hd=1`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    const res = await fetch(endpoint, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return null;

    const payload = (await res.json()) as {
      code?: number;
      data?: {
        id?: string;
        title?: string;
        cover?: string;
        duration?: number;
        play?: string;
        hdplay?: string;
        wmplay?: string;
        music?: string;
        size?: number;
        hd_size?: number;
        author?: { nickname?: string; unique_id?: string };
      };
    };

    const data = payload.data;
    if (payload.code !== 0 || !data || (!data.hdplay && !data.play)) return null;

    const hdUrl = data.hdplay || data.play || '';
    const sdUrl = data.play || data.hdplay || '';
    const audioUrl = data.music || sdUrl;
    const hdSizeMB = Number(((data.hd_size || data.size || 6_000_000) / (1024 * 1024)).toFixed(1));
    const sdSizeMB = Number(((data.size || 3_500_000) / (1024 * 1024)).toFixed(1));

    const formats: FormatOption[] = [
      {
        id: 'tt-mp3-128',
        label: 'MP3 128K',
        subLabel: 'الصوت الأصلي للمقطع',
        kind: 'audio',
        format: 'mp3',
        quality: '128k',
        estimatedSizeMB: Math.max(0.8, Number((sdSizeMB * 0.25).toFixed(1))),
        engine: 'direct',
        directUrl: audioUrl,
      },
      {
        id: 'tt-mp3-320',
        label: 'MP3 320K',
        subLabel: 'صوت عالي النقاء',
        kind: 'audio',
        format: 'mp3',
        quality: '320k',
        estimatedSizeMB: Math.max(1.4, Number((sdSizeMB * 0.4).toFixed(1))),
        engine: 'direct',
        directUrl: audioUrl,
      },
      {
        id: 'tt-sd',
        label: 'MP4 بدون علامة مائية (SD)',
        subLabel: 'حجم خفيف سريع',
        kind: 'video',
        format: 'mp4',
        quality: 'original',
        estimatedSizeMB: sdSizeMB,
        engine: 'direct',
        directUrl: sdUrl,
      },
      {
        id: 'tt-hd',
        label: 'MP4 بدون علامة مائية (HD)',
        subLabel: 'أعلى جودة أصلية',
        kind: 'video',
        format: 'mp4',
        quality: 'original',
        estimatedSizeMB: hdSizeMB,
        engine: 'direct',
        directUrl: hdUrl,
      },
    ];

    return {
      id: `tiktok-${data.id || Date.now()}`,
      title: data.title || 'فيديو تيك توك',
      author: data.author?.nickname || data.author?.unique_id || 'TikTok',
      thumbnail: data.cover || '/src/assets/images/category_cinema_cover_1797498572861.jpg',
      durationSec: Number(data.duration || 0),
      source: 'TikTok',
      category: 'video',
      kind: 'video',
      streamUrl: hdUrl,
      pageUrl: url,
      formats,
      engine: 'direct',
    };
  } catch {
    return null;
  }
}

// External X / Twitter Service (api.fxtwitter.com)
async function analyzeTwitterX(url: string): Promise<MediaItem | null> {
  const parsed = new URL(url);
  const host = parsed.hostname.toLowerCase();
  if (!host.includes('twitter.com') && !host.includes('x.com')) return null;

  const match = parsed.pathname.match(/\/([^/]+)\/status\/(\d+)/);
  if (!match) return null;

  try {
    const endpoint = `https://api.fxtwitter.com/${encodeURIComponent(match[1])}/status/${match[2]}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    const res = await fetch(endpoint, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return null;

    const json = (await res.json()) as {
      code?: number;
      tweet?: {
        text?: string;
        author?: { name?: string; screen_name?: string };
        media?: {
          videos?: Array<{
            url?: string;
            thumbnail_url?: string;
            duration?: number;
            variants?: Array<{ bitrate?: number; url?: string; content_type?: string }>;
          }>;
        };
      };
    };

    const vid = json.tweet?.media?.videos?.[0];
    if (!vid?.url) return null;

    const mp4Variants = (vid.variants || [])
      .filter((v) => v.url && v.content_type === 'video/mp4')
      .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));

    const bestUrl = mp4Variants[0]?.url || vid.url;
    const lowUrl = mp4Variants[mp4Variants.length - 1]?.url || bestUrl;

    const formats: FormatOption[] = [
      {
        id: 'x-mp3-128',
        label: 'MP3 128K',
        subLabel: 'استخراج صوت فقط',
        kind: 'audio',
        format: 'mp3',
        quality: '128k',
        estimatedSizeMB: 1.5,
        engine: 'direct',
        directUrl: bestUrl,
      },
      {
        id: 'x-sd',
        label: '480P MP4',
        subLabel: 'جودة متوسطة',
        kind: 'video',
        format: 'mp4',
        quality: 'original',
        estimatedSizeMB: 4.5,
        engine: 'direct',
        directUrl: lowUrl,
      },
      {
        id: 'x-hd',
        label: 'HD MP4',
        subLabel: 'أعلى جودة متاحة',
        kind: 'video',
        format: 'mp4',
        quality: 'original',
        estimatedSizeMB: 9.0,
        engine: 'direct',
        directUrl: bestUrl,
      },
    ];

    return {
      id: `x-${match[2]}`,
      title: json.tweet?.text?.slice(0, 90) || `X Video @${match[1]}`,
      author: json.tweet?.author?.name || `@${match[1]}`,
      thumbnail: vid.thumbnail_url || '/src/assets/images/category_cinema_cover_1797498572861.jpg',
      durationSec: Math.round(Number(vid.duration || 0)),
      source: 'X / Twitter',
      category: 'video',
      kind: 'video',
      streamUrl: bestUrl,
      pageUrl: url,
      formats,
      engine: 'direct',
    };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Cobalt engine: a single POST resolves direct links for 1000+ sites
// (YouTube, Instagram, TikTok, Reddit, Pinterest, Twitch, SoundCloud, ...).
// Priority: user-configured server -> env server -> rotating public instances.
// ---------------------------------------------------------------------------
const DEFAULT_PUBLIC_COBALT_APIS = [
  'https://cobalt-api.meowing.de',
  'https://cobalt-backend.canine.tools',
  'https://kityune.imput.net',
  'https://nachos.imput.net',
  'https://sunny.imput.net',
  'https://blossom.imput.net',
  'https://capi.3kh0.net',
  'https://downloadapi.stuff.solutions',
];

let preferredCobaltApi = '';

interface CobaltCandidate {
  api: string;
  apiKey?: string;
  timeoutMs: number;
}

function cobaltCandidates(customCobaltUrl?: string): CobaltCandidate[] {
  const custom = customCobaltUrl?.trim();
  const envBase = process.env.COBALT_API_URL?.trim();
  const rawBase = custom || envBase;
  if (rawBase) {
    return [{ api: rawBase, apiKey: custom ? undefined : process.env.COBALT_API_KEY?.trim(), timeoutMs: 20000 }];
  }

  const envList = (process.env.COBALT_PUBLIC_INSTANCES || '')
    .split(',')
    .map((entry) => entry.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  const baseList = envList.length > 0 ? envList : DEFAULT_PUBLIC_COBALT_APIS;
  const ordered = [preferredCobaltApi, ...baseList]
    .filter((api, index, arr) => Boolean(api) && arr.indexOf(api) === index)
    .slice(0, 6);
  return ordered.map((api) => ({ api, timeoutMs: 10000 }));
}

async function resolveWithCobalt(
  mediaUrl: string,
  options: { videoQuality?: string; audioFormat?: string; downloadMode?: 'auto' | 'audio' },
  customCobaltUrl?: string
): Promise<{ ok: true; downloadUrl: string; filename?: string; api: string } | { ok: false; reason?: string }> {
  let lastReason = 'تعذر الاستخراج عبر خوادم Cobalt';

  for (const candidate of cobaltCandidates(customCobaltUrl)) {
    try {
      const validatedBase = await validateExternalUrl(candidate.api);
      const endpoint = validatedBase.toString().replace(/\/+$/, '') + '/';
      const headers: Record<string, string> = {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      };
      if (candidate.apiKey) {
        headers.Authorization = `Api-Key ${candidate.apiKey}`;
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), candidate.timeoutMs);
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers,
          signal: controller.signal,
          body: JSON.stringify({
            url: mediaUrl,
            videoQuality: options.videoQuality || '720',
            audioFormat: options.audioFormat || 'mp3',
            downloadMode: options.downloadMode || 'auto',
          }),
        });

        const json = (await res.json().catch(() => ({}))) as {
          status?: string;
          url?: string;
          filename?: string;
          error?: { code?: string };
        };

        if ((json.status === 'tunnel' || json.status === 'redirect') && json.url) {
          const safeDownloadUrl = (await validateExternalUrl(json.url)).toString();
          preferredCobaltApi = candidate.api;
          return { ok: true, downloadUrl: safeDownloadUrl, filename: json.filename, api: candidate.api };
        }
        if (json.error?.code) lastReason = json.error.code;
        else if (json.status) lastReason = `خادم Cobalt: ${json.status}`;
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      lastReason = err instanceof Error ? err.message : lastReason;
    }
  }

  return { ok: false, reason: lastReason };
}

async function buildCobaltItem(pageUrl: string, downloadUrl: string, html: string): Promise<MediaItem> {
  const ytMeta = await fetchYouTubeOembed(pageUrl);
  const host = new URL(pageUrl).hostname.replace(/^www\./, '');
  const title = ytMeta?.title || extractMetaTag(html, 'og:title') || extractTitleTag(html) || host;
  const thumb =
    ytMeta?.thumbnail ||
    extractMetaTag(html, 'og:image') ||
    '/src/assets/images/category_cinema_cover_1797498572861.jpg';

  return {
    id: `cobalt-${crypto.createHash('md5').update(pageUrl).digest('hex').slice(0, 10)}`,
    title,
    author: ytMeta?.author || host,
    thumbnail: thumb,
    durationSec: 0,
    source: host,
    category: 'video',
    kind: 'video',
    streamUrl: downloadUrl,
    pageUrl,
    formats: buildFormats('video', 16, 'cobalt'),
    engine: 'cobalt',
  };
}

async function fetchYouTubeOembed(url: string): Promise<{ title?: string; author?: string; thumbnail?: string } | null> {
  const host = new URL(url).hostname.toLowerCase();
  if (!host.includes('youtube.com') && !host.includes('youtu.be')) return null;

  try {
    const endpoint = `https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(endpoint, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    const data = (await res.json()) as { title?: string; author_name?: string; thumbnail_url?: string };
    return {
      title: data.title,
      author: data.author_name,
      thumbnail: data.thumbnail_url,
    };
  } catch {
    return null;
  }
}

async function analyzeYouTubeExternal(url: string): Promise<MediaItem | null> {
  const host = new URL(url).hostname.toLowerCase();
  if (!host.includes('youtube.com') && !host.includes('youtu.be')) return null;

  const endpoints = [
    `https://apis.davidcyriltech.my.id/download/ytmp4?url=${encodeURIComponent(url)}&quality=720`,
    `https://apis.davidcyril.name.ng/download/ytmp4?url=${encodeURIComponent(url)}&quality=720`,
  ];

  for (const endpoint of endpoints) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10000);
      const res = await fetch(endpoint, {
        signal: controller.signal,
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
      });
      clearTimeout(timer);
      if (!res.ok) continue;

      const json = (await res.json()) as {
        success?: boolean;
        result?: {
          title?: string;
          thumbnail?: string;
          quality?: string;
          download_url?: string;
        };
      };

      const rawDownload = json.result?.download_url;
      if (!json.success || !rawDownload) continue;

      const validatedDownload = (await validateExternalUrl(rawDownload)).toString();
      const probe = await safeFetch(validatedDownload, {
        method: 'GET',
        headers: { Range: 'bytes=0-512' },
        timeoutMs: 7000,
      }).catch(() => null);

      if (!probe || (probe.response.status !== 200 && probe.response.status !== 206)) {
        await probe?.response.body?.cancel().catch(() => {});
        continue;
      }
      await probe.response.body?.cancel().catch(() => {});

      const ytMeta = await fetchYouTubeOembed(url);
      const qualityLabel = json.result?.quality ? json.result.quality.toUpperCase() : 'MP4';

      const formats: FormatOption[] = [
        {
          id: 'yt-ext-mp3-128',
          label: 'MP3 128K',
          subLabel: 'استخراج صوت MP3',
          kind: 'audio',
          format: 'mp3',
          quality: '128k',
          estimatedSizeMB: 3.2,
          engine: 'direct',
          directUrl: validatedDownload,
        },
        {
          id: 'yt-ext-mp3-320',
          label: 'MP3 320K',
          subLabel: 'صوت نقي عالي الجودة',
          kind: 'audio',
          format: 'mp3',
          quality: '320k',
          estimatedSizeMB: 6.8,
          engine: 'direct',
          directUrl: validatedDownload,
        },
        {
          id: 'yt-ext-m4a',
          label: 'M4A AAC',
          subLabel: 'صوت متوافق مع الهواتف',
          kind: 'audio',
          format: 'm4a',
          quality: '192k',
          estimatedSizeMB: 4.1,
          engine: 'direct',
          directUrl: validatedDownload,
        },
        {
          id: 'yt-ext-mp4',
          label: `${qualityLabel} MP4`,
          subLabel: 'تحميل مباشر عبر خادم خارجي',
          kind: 'video',
          format: 'mp4',
          quality: 'original',
          estimatedSizeMB: 14.0,
          engine: 'direct',
          directUrl: validatedDownload,
        },
      ];

      return {
        id: `yt-ext-${crypto.createHash('md5').update(url).digest('hex').slice(0, 10)}`,
        title: json.result?.title || ytMeta?.title || 'فيديو يوتيوب',
        author: ytMeta?.author || 'YouTube',
        thumbnail: json.result?.thumbnail || ytMeta?.thumbnail || '/src/assets/images/category_cinema_cover_1797498572861.jpg',
        durationSec: 0,
        source: 'YouTube',
        category: 'video',
        kind: 'video',
        streamUrl: validatedDownload,
        pageUrl: url,
        formats,
        engine: 'direct',
      };
    } catch {
      // Try next external provider
    }
  }

  return null;
}

async function analyzeSocialExternal(url: string): Promise<MediaItem | null> {
  const host = new URL(url).hostname.toLowerCase();
  const isFacebook = host.includes('facebook.com') || host.includes('fb.watch');
  const isInstagram = host.includes('instagram.com');
  if (!isFacebook && !isInstagram) return null;

  try {
    const endpoint = isFacebook
      ? `https://apis.davidcyriltech.my.id/facebook?url=${encodeURIComponent(url)}`
      : `https://apis.davidcyriltech.my.id/instagram?url=${encodeURIComponent(url)}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    const res = await fetch(endpoint, {
      signal: controller.signal,
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
    });
    clearTimeout(timer);
    if (!res.ok) return null;

    const json = (await res.json()) as {
      success?: boolean;
      result?: {
        title?: string;
        thumbnail?: string;
        downloadUrl?: string;
        downloads?: {
          hd?: { url?: string };
          sd?: { url?: string };
        };
      } | Array<{ downloadUrl?: string; url?: string; thumbnail?: string }>;
    };

    if (!json.success || !json.result) return null;

    let hdUrl = '';
    let sdUrl = '';
    let title = isFacebook ? 'فيديو فيسبوك' : 'فيديو إنستغرام';
    let thumb = '/src/assets/images/category_cinema_cover_1797498572861.jpg';

    if (Array.isArray(json.result)) {
      const first = json.result[0];
      hdUrl = first?.downloadUrl || first?.url || '';
      sdUrl = hdUrl;
      if (first?.thumbnail) thumb = first.thumbnail;
    } else {
      hdUrl = json.result.downloads?.hd?.url || json.result.downloadUrl || json.result.downloads?.sd?.url || '';
      sdUrl = json.result.downloads?.sd?.url || hdUrl;
      if (json.result.title) title = json.result.title.replace(/\s+/g, ' ').trim();
      if (json.result.thumbnail) thumb = json.result.thumbnail;
    }

    if (!hdUrl) return null;
    const validHd = (await validateExternalUrl(hdUrl)).toString();
    const validSd = sdUrl ? (await validateExternalUrl(sdUrl)).toString() : validHd;

    const formats: FormatOption[] = [
      {
        id: 'soc-mp3',
        label: 'MP3 128K',
        subLabel: 'استخراج الصوت',
        kind: 'audio',
        format: 'mp3',
        quality: '128k',
        estimatedSizeMB: 2.0,
        engine: 'direct',
        directUrl: validHd,
      },
      {
        id: 'soc-sd',
        label: 'SD MP4',
        subLabel: 'جودة متوسطة',
        kind: 'video',
        format: 'mp4',
        quality: 'original',
        estimatedSizeMB: 5.5,
        engine: 'direct',
        directUrl: validSd,
      },
      {
        id: 'soc-hd',
        label: 'HD MP4',
        subLabel: 'أعلى جودة متاحة',
        kind: 'video',
        format: 'mp4',
        quality: 'original',
        estimatedSizeMB: 10.0,
        engine: 'direct',
        directUrl: validHd,
      },
    ];

    return {
      id: `soc-${crypto.createHash('md5').update(url).digest('hex').slice(0, 10)}`,
      title,
      author: isFacebook ? 'Facebook' : 'Instagram',
      thumbnail: thumb,
      durationSec: 0,
      source: isFacebook ? 'Facebook' : 'Instagram',
      category: 'video',
      kind: 'video',
      streamUrl: validHd,
      pageUrl: url,
      formats,
      engine: 'direct',
    };
  } catch {
    return null;
  }
}

interface YtDlpFormat {
  url?: string;
  ext?: string;
  vcodec?: string;
  acodec?: string;
  height?: number;
  filesize?: number;
  filesize_approx?: number;
  protocol?: string;
}

interface YtDlpInfo {
  id?: string;
  title?: string;
  uploader?: string;
  channel?: string;
  thumbnail?: string;
  duration?: number;
  webpage_url?: string;
  extractor_key?: string;
  formats?: YtDlpFormat[];
  url?: string;
}

// YouTube rolling out restrictions per player client: when the default set
// fails (common on datacenter IPs), retrying with an alternate client often
// still resolves googlevideo.com stream URLs. Remember what worked last.
let preferredYtClient = '';

function isYouTubeUrl(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return host === 'youtu.be' || host === 'youtube.com' || host.endsWith('.youtube.com');
  } catch {
    return false;
  }
}

function ytdlpClientAttempts(rawUrl: string): Array<{ label: string; args: string[] }> {
  const attempts: Array<{ label: string; args: string[] }> = [{ label: 'default', args: [] }];
  if (isYouTubeUrl(rawUrl)) {
    const envClient = process.env.YTDLP_CLIENT?.trim() || '';
    if (envClient) {
      attempts.push({ label: envClient, args: ['--extractor-args', `youtube:player_client=${envClient}`] });
    }
    for (const client of ['web_embedded', 'mweb']) {
      if (client === envClient) continue;
      attempts.push({ label: client, args: ['--extractor-args', `youtube:player_client=${client}`] });
    }
    if (preferredYtClient) {
      const idx = attempts.findIndex((attempt) => attempt.label === preferredYtClient);
      if (idx > 0) attempts.unshift(...attempts.splice(idx, 1));
    }
  }
  return attempts;
}

function isBotChallengeMessage(rawMsg: string): boolean {
  const lower = rawMsg.toLowerCase();
  return (
    lower.includes('sign in to confirm') ||
    lower.includes('cookies') ||
    lower.includes('logged-in') ||
    lower.includes('login required') ||
    lower.includes('not a bot')
  );
}

async function analyzeWithYtDlp(
  url: string,
  cookiesText?: string
): Promise<{ ok: true; item: MediaItem } | { ok: false; needsCookies: boolean; reason: string }> {
  const runtime = await ensureYtDlpRuntime();
  if (!runtime) {
    return {
      ok: false,
      needsCookies: false,
      reason: 'تعذر تجهيز محرك yt-dlp على الخادم مؤقتاً. أعد المحاولة بعد دقائق أو أضف خادم Cobalt خارجياً بالأسفل.',
    };
  }

  const cookieFile = await writeTempCookies(cookiesText);
  const attempts = ytdlpClientAttempts(url);
  let sawBotChallenge = false;

  try {
    for (const attempt of attempts) {
      try {
        const args = ['--dump-single-json', '--no-playlist', '--no-warnings', '--socket-timeout', '15', ...attempt.args];
        if (cookieFile) {
          args.push('--cookies', cookieFile);
        }
        args.push(url);

        const { stdout } = await execFileAsync(runtime.cmd, [...runtime.prefixArgs, ...args], {
          timeout: sawBotChallenge ? 20000 : 30000,
          maxBuffer: 15 * 1024 * 1024,
          env: runtime.env ? { ...process.env, ...runtime.env } : process.env,
        });

        const info = JSON.parse(stdout) as YtDlpInfo;
        const formats = Array.isArray(info.formats) ? info.formats : [];
        const hasVideoStreams = formats.some((f) => f.vcodec && f.vcodec !== 'none');
        const kind: 'video' | 'audio' = hasVideoStreams ? 'video' : 'audio';

        const heights = Array.from(new Set(formats.map((f) => f.height || 0).filter((h) => h >= 144)));
        const sizes = formats.map((f) => f.filesize || f.filesize_approx || 0).filter((s) => s > 0);
        const maxBytes =
          sizes.length > 0 ? Math.max(...sizes) : (info.duration || 120) * (kind === 'video' ? 140_000 : 20_000);
        const baseSizeMB = Math.max(1.5, Math.min(200, maxBytes / (1024 * 1024)));

        const progressivePreview =
          formats.find(
            (f) =>
              f.url &&
              f.protocol !== 'm3u8_native' &&
              f.protocol !== 'm3u8' &&
              (kind === 'audio'
                ? (f.ext === 'mp3' || f.ext === 'm4a') && f.acodec !== 'none'
                : f.ext === 'mp4' && f.vcodec !== 'none' && f.acodec !== 'none')
          )?.url ||
          (info.url && /\.(mp4|mp3|m4a|webm)(\?|$)/i.test(info.url) ? info.url : '');

        const sourceHost = new URL(info.webpage_url || url).hostname.replace(/^www\./, '');
        const sourceName = info.extractor_key && info.extractor_key !== 'Generic' ? info.extractor_key : sourceHost;

        const item: MediaItem = {
          id: `ytdlp-${info.id || crypto.randomUUID().slice(0, 8)}`,
          title: info.title || sourceHost,
          author: info.uploader || info.channel || sourceName,
          thumbnail:
            info.thumbnail ||
            (kind === 'audio'
              ? '/src/assets/images/category_music_cover_1797498572686.jpg'
              : '/src/assets/images/category_cinema_cover_1797498572861.jpg'),
          durationSec: Math.round(Number(info.duration || 0)),
          source: sourceName,
          category: kind === 'audio' ? 'music' : 'video',
          kind,
          streamUrl: progressivePreview || '',
          pageUrl: info.webpage_url || url,
          formats: buildFormats(kind, baseSizeMB, 'ytdlp', heights),
          engine: 'ytdlp',
        };

        preferredYtClient = attempt.label === 'default' ? '' : attempt.label;
        return { ok: true, item };
      } catch (err) {
        const rawMsg =
          err && typeof err === 'object' && 'stderr' in err
            ? String((err as { stderr?: unknown }).stderr || '')
            : err instanceof Error
              ? err.message
              : '';
        if (isBotChallengeMessage(rawMsg)) sawBotChallenge = true;
      }
    }

    return {
      ok: false,
      needsCookies: sawBotChallenge,
      reason: sawBotChallenge
        ? 'هذه المنصة تمنع التحميل المباشر من الخوادم السحابية بدون تحقق. يمكنك إضافة رابط خادم Cobalt خارجي أو ملف Cookies بالأسفل لتفعيل التحميل فوراً.'
        : 'تعذر استخراج الصيغ من هذا الرابط مباشرة.',
    };
  } finally {
    await cleanupFiles(cookieFile);
  }
}

async function searchItunes(term: string, entity: 'musicTrack' | 'podcastEpisode', limit = 8): Promise<MediaItem[]> {
  try {
    const endpoint = `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&entity=${entity}&limit=${limit}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(endpoint, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return [];
    const data = (await res.json()) as { results?: Array<Record<string, unknown>> };
    const results = Array.isArray(data.results) ? data.results : [];

    return results
      .filter((r) => typeof r.previewUrl === 'string' && String(r.previewUrl).startsWith('http'))
      .map((r, idx): MediaItem => {
        const rawArt = String(r.artworkUrl100 || r.artworkUrl60 || '');
        const thumb = rawArt
          ? rawArt.replace(/100x100bb/i, '600x600bb')
          : entity === 'podcastEpisode'
            ? '/src/assets/images/category_podcast_cover_1797498572713.jpg'
            : '/src/assets/images/category_music_cover_1797498572686.jpg';
        const durationMs = Number(r.trackTimeMillis || 30000);
        const durationSec = Math.max(15, Math.round(durationMs / 1000));
        const category: Exclude<MediaCategory, 'all'> = entity === 'podcastEpisode' ? 'podcast' : 'music';

        return {
          id: `itunes-${entity}-${String(r.trackId || idx)}`,
          title: String(r.trackName || r.collectionName || 'مقطع صوتي'),
          author: String(r.artistName || r.collectionName || 'فنان مستقل'),
          thumbnail: thumb,
          durationSec: Math.min(durationSec, 3600),
          source: entity === 'podcastEpisode' ? 'Podcast Directory' : 'Music Catalog',
          category,
          kind: 'audio',
          streamUrl: String(r.previewUrl),
          pageUrl: typeof r.trackViewUrl === 'string' ? r.trackViewUrl : undefined,
          formats: buildFormats('audio', 1.8, 'direct'),
          engine: 'direct',
        };
      });
  } catch {
    return [];
  }
}

async function searchInternetArchiveVideos(query: string, limit = 6): Promise<MediaItem[]> {
  try {
    const q = `(${query}) AND mediatype:(movies) AND format:(MPEG4 OR h.264)`;
    const url = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(q)}&fl[]=identifier,title,creator,downloads&sort[]=downloads+desc&rows=${limit}&page=1&output=json`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return [];
    const data = (await res.json()) as {
      response?: { docs?: Array<{ identifier?: string; title?: string; creator?: string | string[] }> };
    };
    const docs = data.response?.docs ?? [];

    const items: MediaItem[] = [];
    for (const doc of docs.slice(0, 4)) {
      if (!doc.identifier) continue;
      const metaRes = await fetch(`https://archive.org/metadata/${encodeURIComponent(doc.identifier)}/files`).catch(
        () => null
      );
      if (!metaRes || !metaRes.ok) continue;
      const metaJson = (await metaRes.json()) as {
        result?: Array<{ name?: string; format?: string; size?: string; length?: string }>;
      };
      const mp4File = (metaJson.result ?? []).find(
        (f) => f.name && f.name.toLowerCase().endsWith('.mp4') && Number(f.size || 0) < MAX_REMOTE_BYTES
      );
      if (!mp4File || !mp4File.name) continue;

      const sizeMB = Number(mp4File.size || 8_000_000) / (1024 * 1024);
      const durationSec = Math.max(20, Math.round(Number(mp4File.length || 90)));
      const authorRaw = Array.isArray(doc.creator) ? doc.creator[0] : doc.creator;

      items.push({
        id: `ia-${doc.identifier}`,
        title: String(doc.title || doc.identifier),
        author: String(authorRaw || 'Internet Archive'),
        thumbnail: `https://archive.org/services/img/${encodeURIComponent(doc.identifier)}`,
        durationSec,
        source: 'Internet Archive',
        category: 'video',
        kind: 'video',
        streamUrl: `https://archive.org/download/${encodeURIComponent(doc.identifier)}/${encodeURIComponent(mp4File.name)}`,
        pageUrl: `https://archive.org/details/${encodeURIComponent(doc.identifier)}`,
        formats: buildFormats('video', sizeMB, 'direct'),
        engine: 'direct',
      });
    }
    return items;
  } catch {
    return [];
  }
}

// Optional YouTube Data API v3 search (Google's official servers).
// Enabled by setting YOUTUBE_API_KEY; results open in the analyzer like any link.
function iso8601ToSeconds(iso: string): number {
  const match = /PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/.exec(iso || '');
  if (!match) return 0;
  return Number(match[1] || 0) * 3600 + Number(match[2] || 0) * 60 + Number(match[3] || 0);
}

async function searchYouTubeVideos(term: string, limit = 4): Promise<MediaItem[]> {
  const apiKey = process.env.YOUTUBE_API_KEY?.trim();
  if (!apiKey) return [];

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const searchRes = await fetch(
      `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&maxResults=${limit}&q=${encodeURIComponent(
        term
      )}&key=${encodeURIComponent(apiKey)}`,
      { signal: controller.signal }
    );
    clearTimeout(timer);
    if (!searchRes.ok) return [];

    const searchJson = (await searchRes.json()) as {
      items?: Array<{
        id?: { videoId?: string };
        snippet?: {
          title?: string;
          channelTitle?: string;
          thumbnails?: { medium?: { url?: string } };
        };
      }>;
    };
    const entries = (searchJson.items ?? [])
      .map((entry) => ({ videoId: entry.id?.videoId || '', snippet: entry.snippet }))
      .filter((entry) => Boolean(entry.videoId));
    if (entries.length === 0) return [];

    const durations = new Map<string, number>();
    try {
      const detailsController = new AbortController();
      const detailsTimer = setTimeout(() => detailsController.abort(), 8000);
      const detailsRes = await fetch(
        `https://www.googleapis.com/youtube/v3/videos?part=contentDetails&id=${entries
          .map((entry) => entry.videoId)
          .join(',')}&key=${encodeURIComponent(apiKey)}`,
        { signal: detailsController.signal }
      );
      clearTimeout(detailsTimer);
      if (detailsRes.ok) {
        const detailsJson = (await detailsRes.json()) as {
          items?: Array<{ id?: string; contentDetails?: { duration?: string } }>;
        };
        for (const detail of detailsJson.items ?? []) {
          if (detail.id) durations.set(detail.id, iso8601ToSeconds(detail.contentDetails?.duration || ''));
        }
      }
    } catch {
      // Durations are optional metadata.
    }

    return entries.map(
      (entry): MediaItem => ({
        id: `ytapi-${entry.videoId}`,
        title: entry.snippet?.title || 'فيديو YouTube',
        author: entry.snippet?.channelTitle || 'YouTube',
        thumbnail:
          entry.snippet?.thumbnails?.medium?.url || '/src/assets/images/category_cinema_cover_1797498572861.jpg',
        durationSec: durations.get(entry.videoId) || 0,
        source: 'YouTube',
        category: 'video',
        kind: 'video',
        streamUrl: '',
        pageUrl: `https://www.youtube.com/watch?v=${entry.videoId}`,
        formats: buildFormats('video', 14, 'ytdlp'),
        engine: 'ytdlp',
      })
    );
  } catch {
    return [];
  }
}

function extractMetaTag(html: string, key: string): string | undefined {
  const regex = new RegExp(
    `<meta[^>]+(?:property|name)=["']${key}["'][^>]+content=["']([^"']+)["'][^>]*>|<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${key}["'][^>]*>`,
    'i'
  );
  const match = html.match(regex);
  return (match?.[1] || match?.[2])?.trim();
}

function extractTitleTag(html: string): string | undefined {
  const match = html.match(/<title[^>]*>([^<]+)<\/title>/i);
  return match?.[1]?.trim();
}

function extractDirectMediaFromHtml(html: string, baseUrl: string): string | undefined {
  const ogVideo =
    extractMetaTag(html, 'og:video:secure_url') ||
    extractMetaTag(html, 'og:video:url') ||
    extractMetaTag(html, 'og:video');
  if (ogVideo && /\.(mp4|webm|m4v|mp3|m4a|ogg)(\?|$)/i.test(ogVideo)) {
    return new URL(ogVideo, baseUrl).toString();
  }

  const ogAudio = extractMetaTag(html, 'og:audio:secure_url') || extractMetaTag(html, 'og:audio');
  if (ogAudio && /\.(mp3|m4a|ogg|wav)(\?|$)/i.test(ogAudio)) {
    return new URL(ogAudio, baseUrl).toString();
  }

  const mediaSrcMatch = html.match(
    /<(?:video|audio|source)[^>]+src=["']([^"']+\.(?:mp4|webm|mp3|m4a|wav|ogg)(?:\?[^"']*)?)["']/i
  );
  if (mediaSrcMatch?.[1]) {
    return new URL(mediaSrcMatch[1], baseUrl).toString();
  }

  return undefined;
}

async function probeRemoteMedia(url: string): Promise<{ durationSec: number; hasVideo: boolean }> {
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', url],
      { timeout: 8000 }
    );
    const parsed = JSON.parse(stdout) as {
      format?: { duration?: string };
      streams?: Array<{ codec_type?: string }>;
    };
    const durationSec = Math.max(10, Math.round(Number(parsed.format?.duration || 60)));
    const hasVideo = (parsed.streams ?? []).some((s) => s.codec_type === 'video');
    return { durationSec, hasVideo };
  } catch {
    return { durationSec: 60, hasVideo: !/\.(mp3|m4a|wav|ogg)(\?|$)/i.test(url) };
  }
}

async function downloadToTempFile(url: string, destPath: string): Promise<void> {
  const { response } = await safeFetch(url, { timeoutMs: 30000 });
  if (!response.ok || !response.body) {
    throw new Error(`فشل جلب الملف من المصدر (${response.status})`);
  }

  const contentLength = Number(response.headers.get('content-length') || 0);
  if (contentLength > MAX_REMOTE_BYTES) {
    throw new Error('حجم الملف يتجاوز الحد الأقصى المسموح به (250 ميجابايت)');
  }

  const reader = response.body.getReader();
  const writer = fs.createWriteStream(destPath);
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_REMOTE_BYTES) {
        throw new Error('تجاوز الملف الحد الأقصى للحجم المسموح');
      }
      if (!writer.write(value)) {
        await new Promise<void>((resolve) => writer.once('drain', resolve));
      }
    }
    await new Promise<void>((resolve, reject) => {
      writer.end(() => resolve());
      writer.on('error', reject);
    });
  } catch (err) {
    writer.destroy();
    throw err;
  }
}

// Hosts that always serve an HTML page (never a raw media stream): probing
// them with a Range request only wastes time, so analysis goes straight to
// the extraction engines and HTML is fetched lazily for metadata only.
const KNOWN_PAGE_HOSTS = [
  'youtube.com',
  'youtu.be',
  'tiktok.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'facebook.com',
  'fb.watch',
  'threads.net',
  'snapchat.com',
  'snap.com',
  'pinterest.com',
  'reddit.com',
  'soundcloud.com',
  'twitch.tv',
  'vimeo.com',
  'dailymotion.com',
  'tumblr.com',
  'vk.com',
  'ok.ru',
  'kick.com',
  'bilibili.com',
  'linkedin.com',
  'likee.app',
  'sharechat.com',
  'rumble.com',
  'mixcloud.com',
  'imgur.com',
  'streamable.com',
];

function isKnownPageHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^(www|m|mobile|music|gaming)\./, '');
  return KNOWN_PAGE_HOSTS.some((base) => host === base || host.endsWith(`.${base}`));
}

async function readBodyText(response: globalThis.Response, maxBytes: number): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return '';

  const decoder = new TextDecoder();
  let text = '';
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    text += decoder.decode(value, { stream: true });
    if (total >= maxBytes) {
      await reader.cancel().catch(() => {});
      break;
    }
  }
  return text;
}

async function fetchHtmlSnippet(pageUrl: string): Promise<string> {
  try {
    const { response } = await safeFetch(pageUrl, {
      timeoutMs: 10000,
      headers: { Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' },
    });
    const text = await readBodyText(response, MAX_HTML_BYTES);
    await response.body?.cancel().catch(() => {});
    return text;
  } catch {
    return '';
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '512kb' }));

  ensureYtDlpRuntime().catch(() => {});
  ensureFfmpeg().catch(() => {});

  const upload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, TMP_DIR),
      filename: (_req, file, cb) => {
        const ext = path.extname(file.originalname || '').replace(/[^a-zA-Z0-9.]/g, '').slice(0, 10);
        cb(null, `${crypto.randomUUID()}${ext}`);
      },
    }),
    limits: { fileSize: MAX_REMOTE_BYTES },
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      service: 'SnapPure Universal Media Engine',
      ytdlp: ytdlpRuntime
        ? {
            ready: true,
            source: ytdlpRuntime.source,
            stale: Date.now() - ytdlpRuntime.installedAt > YTDLP_STALE_MS,
          }
        : { ready: false },
      ffmpeg: ffmpegRuntime ? { ready: true, source: ffmpegRuntime.source } : { ready: false },
      cobalt: {
        custom: Boolean(process.env.COBALT_API_URL?.trim()),
        publicInstances: DEFAULT_PUBLIC_COBALT_APIS.length,
        preferred: preferredCobaltApi || null,
      },
      youtubeApi: Boolean(process.env.YOUTUBE_API_KEY?.trim()),
    });
  });

  app.get('/api/discover', async (req: Request, res: Response) => {
    const q = String(req.query.q || '').trim().slice(0, 80);
    if (!q) {
      res.json({ items: [] });
      return;
    }

    const [music, podcasts, archiveVideos, youtubeVideos] = await Promise.all([
      searchItunes(q, 'musicTrack', 6),
      searchItunes(q, 'podcastEpisode', 4),
      searchInternetArchiveVideos(q, 4),
      searchYouTubeVideos(q, 4),
    ]);

    res.json({ items: [...youtubeVideos, ...archiveVideos, ...music, ...podcasts] });
  });

  app.post('/api/analyze', async (req: Request, res: Response) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    const cookiesText = typeof req.body?.cookiesText === 'string' ? req.body.cookiesText : undefined;
    const externalApiUrl = typeof req.body?.externalApiUrl === 'string' ? req.body.externalApiUrl : undefined;

    if (!rawUrl) {
      res.status(400).json({ supported: false, reason: 'يرجى إدخال رابط صحيح.' } satisfies AnalyzeResponse);
      return;
    }

    try {
      const parsed = await validateExternalUrl(rawUrl);
      const urlStr = parsed.toString();

      // 1. Dedicated external TikTok API (watermark-free HD + MP3)
      const tikTokItem = await analyzeTikTok(urlStr);
      if (tikTokItem) {
        res.json({ supported: true, item: tikTokItem } satisfies AnalyzeResponse);
        return;
      }

      // 2. Dedicated external X/Twitter API
      const twitterItem = await analyzeTwitterX(urlStr);
      if (twitterItem) {
        res.json({ supported: true, item: twitterItem } satisfies AnalyzeResponse);
        return;
      }

      // 3+4. Generic URLs are probed for a direct media stream and an HTML
      // snippet; known platform pages skip straight to the extraction engines.
      const knownPage = isKnownPageHost(parsed.hostname);
      let html = '';
      let finalUrl = urlStr;

      if (!knownPage) {
        const { response, finalUrl: redirectedUrl } = await safeFetch(urlStr, {
          method: 'GET',
          headers: { Range: 'bytes=0-65535' },
          timeoutMs: 12000,
        });
        finalUrl = redirectedUrl;

        const contentType = (response.headers.get('content-type') || '').toLowerCase();
        const contentLength = Number(response.headers.get('content-length') || 0);
        const isDirectMedia =
          contentType.startsWith('video/') ||
          contentType.startsWith('audio/') ||
          /\.(mp4|webm|mov|mp3|m4a|wav|ogg)(\?|$)/i.test(finalUrl);

        if (isDirectMedia) {
          await response.body?.cancel();
          const probe = await probeRemoteMedia(finalUrl);
          const kind = probe.hasVideo && !contentType.startsWith('audio/') ? 'video' : 'audio';
          const sizeMB = contentLength > 0 ? contentLength / (1024 * 1024) : kind === 'video' ? 14 : 3.2;
          const cleanName =
            decodeURIComponent(path.basename(new URL(finalUrl).pathname).replace(/\.[^.]+$/, '')) ||
            'ملف وسائط مباشر';

          const item: MediaItem = {
            id: `direct-${crypto.createHash('md5').update(finalUrl).digest('hex').slice(0, 10)}`,
            title: cleanName,
            author: new URL(finalUrl).hostname,
            thumbnail:
              kind === 'video'
                ? '/src/assets/images/category_cinema_cover_1797498572861.jpg'
                : '/src/assets/images/category_music_cover_1797498572686.jpg',
            durationSec: probe.durationSec,
            source: new URL(finalUrl).hostname,
            category: kind === 'video' ? 'video' : 'music',
            kind,
            streamUrl: finalUrl,
            formats: buildFormats(kind, sizeMB, 'direct'),
            engine: 'direct',
          };

          res.json({ supported: true, item } satisfies AnalyzeResponse);
          return;
        }

        html = await readBodyText(response, MAX_HTML_BYTES);
        await response.body?.cancel().catch(() => {});
      }

      // 5. A user-configured Cobalt server keeps priority over the other engines.
      const hasCustomCobalt = Boolean(externalApiUrl?.trim() || process.env.COBALT_API_URL?.trim());
      if (hasCustomCobalt) {
        const cobaltTest = await resolveWithCobalt(
          finalUrl,
          { videoQuality: '720', downloadMode: 'auto' },
          externalApiUrl
        );
        if (cobaltTest.ok) {
          const htmlForItem = html || (await fetchHtmlSnippet(finalUrl));
          const item = await buildCobaltItem(finalUrl, cobaltTest.downloadUrl, htmlForItem);
          res.json({ supported: true, item } satisfies AnalyzeResponse);
          return;
        }
      }

      // 6. Universal yt-dlp extractor (YouTube + 1000+ other sites)
      const ytdlpResult = await analyzeWithYtDlp(finalUrl, cookiesText);
      if (ytdlpResult.ok) {
        res.json({ supported: true, item: ytdlpResult.item } satisfies AnalyzeResponse);
        return;
      }

      // 6b. Public Cobalt instance chain — keeps YouTube and social platforms
      // downloadable even when yt-dlp is blocked from this server's IP.
      if (!hasCustomCobalt && knownPage) {
        const cobaltTest = await resolveWithCobalt(finalUrl, { videoQuality: '720', downloadMode: 'auto' });
        if (cobaltTest.ok) {
          const htmlForItem = html || (await fetchHtmlSnippet(finalUrl));
          const item = await buildCobaltItem(finalUrl, cobaltTest.downloadUrl, htmlForItem);
          res.json({ supported: true, item } satisfies AnalyzeResponse);
          return;
        }
      }

      // 7. Try external YouTube & Social relay APIs when datacenter yt-dlp requires verification
      const externalYtItem = await analyzeYouTubeExternal(finalUrl);
      if (externalYtItem) {
        res.json({ supported: true, item: externalYtItem } satisfies AnalyzeResponse);
        return;
      }

      const externalSocialItem = await analyzeSocialExternal(finalUrl);
      if (externalSocialItem) {
        res.json({ supported: true, item: externalSocialItem } satisfies AnalyzeResponse);
        return;
      }

      // 8. Direct HTML media scraping fallback (HTML is fetched lazily here)
      if (!html) html = await fetchHtmlSnippet(finalUrl);
      const ytMeta = await fetchYouTubeOembed(finalUrl);
      const title =
        ytMeta?.title ||
        extractMetaTag(html, 'og:title') ||
        extractMetaTag(html, 'twitter:title') ||
        extractTitleTag(html) ||
        new URL(finalUrl).hostname;
      const thumb =
        ytMeta?.thumbnail ||
        extractMetaTag(html, 'og:image') ||
        extractMetaTag(html, 'twitter:image') ||
        '/src/assets/images/snappure_hero_banner_1797498571818.jpg';

      const directFromPage = extractDirectMediaFromHtml(html, finalUrl);
      if (directFromPage) {
        const validatedStream = (await validateExternalUrl(directFromPage)).toString();
        const isAudio = /\.(mp3|m4a|wav|ogg)(\?|$)/i.test(validatedStream);
        const item: MediaItem = {
          id: `page-${crypto.createHash('md5').update(validatedStream).digest('hex').slice(0, 10)}`,
          title,
          author: new URL(finalUrl).hostname,
          thumbnail: thumb,
          durationSec: 120,
          source: new URL(finalUrl).hostname,
          category: isAudio ? 'music' : 'video',
          kind: isAudio ? 'audio' : 'video',
          streamUrl: validatedStream,
          pageUrl: finalUrl,
          formats: buildFormats(isAudio ? 'audio' : 'video', isAudio ? 4.2 : 18, 'direct'),
          engine: 'direct',
        };
        res.json({ supported: true, item } satisfies AnalyzeResponse);
        return;
      }

      const host = new URL(finalUrl).hostname;
      res.json({
        supported: false,
        previewOnly: true,
        needsCookies: ytdlpResult.needsCookies,
        reason: ytdlpResult.reason,
        item: {
          id: `preview-${Date.now()}`,
          title,
          author: ytMeta?.author || host,
          thumbnail: thumb,
          durationSec: 0,
          source: host,
          category: 'video',
          kind: 'video',
          streamUrl: '',
          pageUrl: finalUrl,
          formats: [],
        },
      } satisfies AnalyzeResponse);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'تعذر تحليل الرابط المطلوب.';
      res.status(400).json({ supported: false, reason: message } satisfies AnalyzeResponse);
    }
  });

  app.post('/api/download', async (req: Request, res: Response) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url : '';
    const format = String(req.body?.format || 'mp4');
    const quality = String(req.body?.quality || 'original');
    const title = String(req.body?.title || 'snappure-media');
    const engine = req.body?.engine === 'ytdlp' ? 'ytdlp' : req.body?.engine === 'cobalt' ? 'cobalt' : 'direct';
    const cookiesText = typeof req.body?.cookiesText === 'string' ? req.body.cookiesText : undefined;
    const externalApiUrl = typeof req.body?.externalApiUrl === 'string' ? req.body.externalApiUrl : undefined;

    const allowedFormats = new Set(['mp3', 'm4a', 'mp4']);
    const allowedQualities = new Set(['128k', '192k', '320k', '360p', '480p', '720p', '1080p', 'original']);

    if (!rawUrl || !allowedFormats.has(format) || !allowedQualities.has(quality)) {
      res.status(400).json({ error: 'معاملات التحميل غير صالحة' });
      return;
    }

    let inputTmp: string | undefined;
    let outputTmp: string | undefined;
    let cookieFile: string | undefined;

    try {
      const validated = await validateExternalUrl(rawUrl);

      if (engine === 'cobalt') {
        const isAudio = format === 'mp3' || format === 'm4a';
        const videoQuality = quality.replace('p', '') || '720';
        const resolved = await resolveWithCobalt(
          validated.toString(),
          {
            videoQuality,
            audioFormat: format === 'm4a' ? 'best' : 'mp3',
            downloadMode: isAudio ? 'audio' : 'auto',
          },
          externalApiUrl
        );
        if (!resolved.ok) {
          throw new Error(resolved.reason || 'فشل الاستخراج عبر خادم Cobalt');
        }
        const { response } = await safeFetch(resolved.downloadUrl, { timeoutMs: 45000 });
        if (!response.ok || !response.body) {
          throw new Error('تعذر تنزيل الملف من خادم Cobalt');
        }
        const length = response.headers.get('content-length');
        const downloadName = sanitizeDownloadName(title, format);
        res.setHeader(
          'Content-Type',
          response.headers.get('content-type') || (format === 'mp3' ? 'audio/mpeg' : 'video/mp4')
        );
        if (length) res.setHeader('Content-Length', length);
        res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(downloadName)}`);

        const reader = response.body.getReader();
        let sentBytes = 0;
        req.on('close', () => {
          reader.cancel().catch(() => {});
        });
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          sentBytes += value.byteLength;
          if (sentBytes > MAX_REMOTE_BYTES) {
            reader.cancel().catch(() => {});
            break;
          }
          if (!res.write(value)) {
            await new Promise<void>((resolve) => res.once('drain', resolve));
          }
        }
        res.end();
        return;
      }

      if (engine === 'ytdlp') {
        const runtime = await ensureYtDlpRuntime();
        if (!runtime) {
          throw new Error('محرك yt-dlp غير جاهز على الخادم حالياً. حاول مرة أخرى بعد قليل.');
        }
        const ffmpegInfo = await ensureFfmpeg();
        cookieFile = await writeTempCookies(cookiesText);
        const baseName = crypto.randomUUID();
        const templatePath = path.join(TMP_DIR, `${baseName}.%(ext)s`);

        const baseArgs: string[] = ['--no-playlist', '--no-warnings', '--max-filesize', '240M'];
        if (ffmpegInfo) {
          baseArgs.push('--ffmpeg-location', ffmpegInfo.path);
        }
        if (cookieFile) {
          baseArgs.push('--cookies', cookieFile);
        }

        const isAudioRequest = format === 'mp3' || format === 'm4a';
        if (isAudioRequest && !ffmpegInfo) {
          throw new Error('استخراج الصوت يتطلب أداة ffmpeg وهي غير متوفرة على الخادم حالياً.');
        }

        if (format === 'mp3') {
          baseArgs.push('-x', '--audio-format', 'mp3', '--audio-quality', quality === '320k' ? '0' : '5');
        } else if (format === 'm4a') {
          baseArgs.push('-x', '--audio-format', 'm4a', '--audio-quality', '2');
        } else {
          const heightLimit =
            quality === '360p' ? '360' : quality === '480p' ? '480' : quality === '720p' ? '720' : '1080';
          if (ffmpegInfo) {
            baseArgs.push(
              '-f',
              `bv*[height<=${heightLimit}]+ba/b[height<=${heightLimit}]/b`,
              '--merge-output-format',
              'mp4'
            );
          } else {
            // No ffmpeg: fall back to progressive-only streams (no A/V merging).
            baseArgs.push('-f', `b[height<=${heightLimit}]/b`);
          }
        }

        // Retry across YouTube player clients when the default set is blocked.
        const attempts = ytdlpClientAttempts(validated.toString());
        let lastFailure: unknown = null;
        for (let attemptIndex = 0; attemptIndex < attempts.length; attemptIndex += 1) {
          const attempt = attempts[attemptIndex];
          try {
            const args = [...baseArgs, ...attempt.args, '-o', templatePath, validated.toString()];
            await execFileAsync(runtime.cmd, [...runtime.prefixArgs, ...args], {
              timeout: attemptIndex === 0 ? 180000 : 90000,
              maxBuffer: 10 * 1024 * 1024,
              env: runtime.env ? { ...process.env, ...runtime.env } : process.env,
            });
          } catch (err) {
            lastFailure = err;
            continue;
          }

          const filesInTmp = await fsp.readdir(TMP_DIR);
          const producedFile = filesInTmp.find(
            (f) => f.startsWith(`${baseName}.`) && !f.endsWith('.part') && !f.endsWith('.ytdl')
          );
          if (producedFile) {
            preferredYtClient = attempt.label === 'default' ? '' : attempt.label;
            outputTmp = path.resolve(TMP_DIR, producedFile);
            if (!outputTmp.startsWith(TMP_DIR + path.sep)) {
              throw new Error('مسار ملف غير صالح');
            }
            break;
          }
          lastFailure = new Error('لم ينتج الخادم ملفاً قابلاً للتنزيل');
        }

        if (!outputTmp) {
          const rawFailure =
            lastFailure && typeof lastFailure === 'object' && 'stderr' in lastFailure
              ? String((lastFailure as { stderr?: unknown }).stderr || '')
              : lastFailure instanceof Error
                ? lastFailure.message
                : '';
          if (isBotChallengeMessage(rawFailure)) {
            throw new Error(
              'هذه المنصة تتحقق من الهوية قبل التحميل. أضف ملف Cookies من الإعدادات أو خادم Cobalt خارجي لإتمام التحميل.'
            );
          }
          throw new Error('تعذر إتمام التحميل عبر yt-dlp من هذا الرابط. جرّب مرة أخرى أو غيّر الصيغة المطلوبة.');
        }

        const stat = await fsp.stat(outputTmp);
        const realExt = path.extname(outputTmp).replace('.', '') || format;
        const downloadName = sanitizeDownloadName(title, realExt);
        const mimeMap: Record<string, string> = {
          mp3: 'audio/mpeg',
          m4a: 'audio/mp4',
          mp4: 'video/mp4',
          webm: 'video/webm',
        };

        res.setHeader('Content-Type', mimeMap[realExt] || 'application/octet-stream');
        res.setHeader('Content-Length', String(stat.size));
        res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(downloadName)}`);

        const stream = fs.createReadStream(outputTmp);
        stream.pipe(res);
        await new Promise<void>((resolve, reject) => {
          res.on('finish', resolve);
          res.on('close', resolve);
          stream.on('error', reject);
        });
        return;
      }

      if (format === 'mp4' && quality === 'original') {
        const { response } = await safeFetch(validated.toString(), { timeoutMs: 30000 });
        if (!response.ok || !response.body) {
          res.status(502).json({ error: 'تعذر جلب الملف من المصدر' });
          return;
        }
        const length = response.headers.get('content-length');
        const downloadName = sanitizeDownloadName(title, 'mp4');
        res.setHeader('Content-Type', response.headers.get('content-type') || 'video/mp4');
        if (length) res.setHeader('Content-Length', length);
        res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(downloadName)}`);

        const reader = response.body.getReader();
        let sentBytes = 0;
        req.on('close', () => {
          reader.cancel().catch(() => {});
        });
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          sentBytes += value.byteLength;
          if (sentBytes > MAX_REMOTE_BYTES) {
            reader.cancel().catch(() => {});
            break;
          }
          if (!res.write(value)) {
            await new Promise<void>((resolve) => res.once('drain', resolve));
          }
        }
        res.end();
        return;
      }

      inputTmp = safeTempPath('.input');
      outputTmp = safeTempPath(`.${format}`);
      await downloadToTempFile(validated.toString(), inputTmp);

      const args: string[] = ['-y', '-i', inputTmp];
      if (format === 'mp3') {
        const bitrate = quality === '320k' ? '320k' : '128k';
        args.push('-vn', '-acodec', 'libmp3lame', '-b:a', bitrate, outputTmp);
      } else if (format === 'm4a') {
        args.push('-vn', '-acodec', 'aac', '-b:a', '192k', '-movflags', '+faststart', outputTmp);
      } else {
        const height = quality === '360p' ? '360' : quality === '480p' ? '480' : '720';
        args.push(
          '-vf',
          `scale=-2:'min(ih,${height})'`,
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-crf',
          '24',
          '-c:a',
          'aac',
          '-b:a',
          '128k',
          '-movflags',
          '+faststart',
          outputTmp
        );
      }

      const ffmpegInfo = await ensureFfmpeg();
      if (!ffmpegInfo) {
        throw new Error('أداة ffmpeg غير متوفرة على الخادم حالياً. حاول مرة أخرى بعد قليل.');
      }
      await execFileAsync(ffmpegInfo.path, args, { timeout: 120000 });

      const stat = await fsp.stat(outputTmp);
      const downloadName = sanitizeDownloadName(title, format);
      const mimeMap: Record<string, string> = {
        mp3: 'audio/mpeg',
        m4a: 'audio/mp4',
        mp4: 'video/mp4',
      };

      res.setHeader('Content-Type', mimeMap[format] || 'application/octet-stream');
      res.setHeader('Content-Length', String(stat.size));
      res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(downloadName)}`);

      const stream = fs.createReadStream(outputTmp);
      stream.pipe(res);
      await new Promise<void>((resolve, reject) => {
        res.on('finish', resolve);
        res.on('close', resolve);
        stream.on('error', reject);
      });
    } catch (err) {
      if (!res.headersSent) {
        const msg = err instanceof Error ? err.message : 'فشلت معالجة التحميل';
        res.status(400).json({ error: msg });
      }
    } finally {
      await cleanupFiles(inputTmp, outputTmp, cookieFile);
    }
  });

  app.post('/api/convert-local', upload.single('file'), async (req: Request, res: Response) => {
    const uploadedPath = req.file?.path;
    if (!uploadedPath) {
      res.status(400).json({ error: 'يرجى اختيار ملف فيديو أو صوت أولاً.' });
      return;
    }

    const format = String(req.body?.format || 'mp3');
    const bitrate = String(req.body?.bitrate || '192k');
    const allowedFormats = new Set(['mp3', 'm4a', 'wav']);
    const allowedBitrates = new Set(['128k', '192k', '320k']);

    if (!allowedFormats.has(format) || !allowedBitrates.has(bitrate)) {
      await cleanupFiles(uploadedPath);
      res.status(400).json({ error: 'صيغة التحويل المطلوبة غير مدعومة.' });
      return;
    }

    let outputTmp: string | undefined;
    try {
      const resolvedInput = path.resolve(uploadedPath);
      if (!resolvedInput.startsWith(TMP_DIR + path.sep)) {
        throw new Error('مسار ملف غير صالح');
      }

      outputTmp = safeTempPath(`.${format}`);
      const args: string[] = ['-y', '-i', resolvedInput, '-vn'];

      if (format === 'mp3') {
        args.push('-acodec', 'libmp3lame', '-b:a', bitrate, outputTmp);
      } else if (format === 'm4a') {
        args.push('-acodec', 'aac', '-b:a', bitrate, '-movflags', '+faststart', outputTmp);
      } else {
        args.push('-acodec', 'pcm_s16le', outputTmp);
      }

      const ffmpegInfo = await ensureFfmpeg();
      if (!ffmpegInfo) {
        throw new Error('أداة ffmpeg غير متوفرة على الخادم حالياً. حاول مرة أخرى بعد قليل.');
      }
      await execFileAsync(ffmpegInfo.path, args, { timeout: 120000 });
      const stat = await fsp.stat(outputTmp);
      const originalBase = path.basename(req.file?.originalname || 'converted-audio', path.extname(req.file?.originalname || ''));
      const downloadName = sanitizeDownloadName(originalBase, format);
      const mimeMap: Record<string, string> = {
        mp3: 'audio/mpeg',
        m4a: 'audio/mp4',
        wav: 'audio/wav',
      };

      res.setHeader('Content-Type', mimeMap[format] || 'audio/mpeg');
      res.setHeader('Content-Length', String(stat.size));
      res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(downloadName)}`);

      const stream = fs.createReadStream(outputTmp);
      stream.pipe(res);
      await new Promise<void>((resolve, reject) => {
        res.on('finish', resolve);
        res.on('close', resolve);
        stream.on('error', reject);
      });
    } catch (err) {
      if (!res.headersSent) {
        const msg = err instanceof Error ? err.message : 'فشل تحويل الملف';
        res.status(400).json({ error: msg });
      }
    } finally {
      await cleanupFiles(uploadedPath, outputTmp);
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    process.env.DISABLE_HMR = 'true';
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    app.get('/@vite/client', (_req: Request, res: Response) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    accept() {},
    prune() {},
    dispose() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
    data: {},
  };
}
export function injectQuery(url) { return url; }
export class ErrorOverlay {}
`);
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SnapPure server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
