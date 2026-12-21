export interface ScannedMediaFile {
  title: string;
  filePath: string;
  durationSec: number;
  durationError?: boolean;
  season?: number;
  episodeNumber?: number;
}

interface DesktopMediaPickResult {
  name: string;
  filePath: string;
  previewUrl: string;
  durationSec?: number;
}

export function isElectronDesktop(): boolean {
  return Boolean(
    (window as unknown as { canalflowDesktop?: { isDesktop?: boolean } }).canalflowDesktop
      ?.isDesktop
  );
}

function cleanTitleFromFilename(filename: string): string {
  return filename
    .replace(/\.[^/.]+$/, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

export function parseEpisodeMetadata(filename: string, fallbackIdx: number): {
  season: number;
  episodeNumber: number;
  title: string;
} {
  const base = cleanTitleFromFilename(filename);
  const sxe =
    base.match(/\bS(\d{1,2})\s*[EexX](\d{1,4})\b/i) ||
    base.match(/\bT(\d{1,2})\s*[EeCc](\d{1,4})\b/i) ||
    base.match(/\b(\d{1,2})x(\d{1,4})\b/i);
  if (sxe) {
    return {
      season: Number(sxe[1]) || 1,
      episodeNumber: Number(sxe[2]) || fallbackIdx + 1,
      title: base.replace(sxe[0], '').replace(/^[\s\-·]+/, '').trim() || base,
    };
  }
  const explicitEp = base.match(
    /(?:cap[ií]tulo|cap|episodio|ep|parte|nro|no\.?|#)\s*\.?\s*(\d{1,4})/i
  );
  if (explicitEp) {
    return {
      season: 1,
      episodeNumber: Number(explicitEp[1]) || fallbackIdx + 1,
      title: base,
    };
  }
  const cleanedNoRes = base.replace(/\b(?:2160|1080|720|480)p\b/gi, '').replace(/\b(19|20)\d{2}\b/g, '');
  const numOnly = cleanedNoRes.match(/\b(\d{1,4})\b/);
  return {
    season: 1,
    episodeNumber: numOnly ? Number(numOnly[1]) || fallbackIdx + 1 : fallbackIdx + 1,
    title: base,
  };
}

export function readMediaDurationFromUrl(srcUrl: string, revokeAfter = false): Promise<number> {
  return new Promise((resolve) => {
    const video = document.createElement('video');
    video.preload = 'metadata';

    const cleanup = (sec: number) => {
      video.removeAttribute('src');
      video.load();
      if (revokeAfter) {
        URL.revokeObjectURL(srcUrl);
      }
      resolve(sec);
    };

    const timeout = window.setTimeout(() => cleanup(0), 6000);

    video.onloadedmetadata = () => {
      window.clearTimeout(timeout);
      const dur = Number.isFinite(video.duration) && video.duration > 0 ? Math.round(video.duration) : 0;
      cleanup(dur);
    };

    video.onerror = () => {
      window.clearTimeout(timeout);
      cleanup(0);
    };

    video.src = srcUrl;
  });
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, idx: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const runWorker = async () => {
    while (cursor < items.length) {
      const current = cursor++;
      results[current] = await worker(items[current], current);
    }
  };
  const workers = Array.from({ length: Math.min(limit, Math.max(1, items.length)) }, () =>
    runWorker()
  );
  await Promise.all(workers);
  return results;
}

export async function scanFromDesktopDialog(mode: 'files' | 'folder'): Promise<ScannedMediaFile[]> {
  const desktop = (
    window as unknown as {
      canalflowDesktop?: {
        pickVideoFiles?: () => Promise<DesktopMediaPickResult[]>;
        pickVideoFolder?: () => Promise<DesktopMediaPickResult[]>;
      };
    }
  ).canalflowDesktop;

  const picked =
    mode === 'folder'
      ? await desktop?.pickVideoFolder?.()
      : await desktop?.pickVideoFiles?.();

  if (!picked || picked.length === 0) return [];

  const sorted = [...picked].sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { numeric: true })
  );

  return mapWithConcurrency(sorted, 6, async (item, i) => {
    const probed =
      typeof item.durationSec === 'number' && Number.isFinite(item.durationSec) && item.durationSec > 0
        ? Math.round(item.durationSec)
        : 0;
    const durationSec = probed > 0 ? probed : await readMediaDurationFromUrl(item.previewUrl, false);
    const parsedEp = parseEpisodeMetadata(item.name, i);
    return {
      title: cleanTitleFromFilename(item.name),
      filePath: item.filePath,
      durationSec,
      durationError: durationSec <= 0,
      season: parsedEp.season,
      episodeNumber: parsedEp.episodeNumber,
    };
  });
}

export async function scanFromBrowserFileList(
  fileList: FileList,
  baseFolderPrefix = 'C:\\vMixMedia\\'
): Promise<ScannedMediaFile[]> {
  const rawFiles = Array.from(fileList)
    .filter(
      (f) =>
        /\.(mp4|mov|mkv|avi|ts|m4v|webm|wmv|flv|mpg|mpeg|mp3|wav|aac|ogg|flac)$/i.test(f.name) ||
        f.type.startsWith('video/') ||
        f.type.startsWith('audio/')
    )
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

  const normalizedPrefix =
    baseFolderPrefix.endsWith('\\') || baseFolderPrefix.endsWith('/')
      ? baseFolderPrefix
      : `${baseFolderPrefix}\\`;

  return mapWithConcurrency(rawFiles, 6, async (file, i) => {
    const objectUrl = URL.createObjectURL(file);
    const durationSec = await readMediaDurationFromUrl(objectUrl, true);
    const parsedEp = parseEpisodeMetadata(file.name, i);
    return {
      title: cleanTitleFromFilename(file.name),
      filePath: `${normalizedPrefix}${file.name}`,
      durationSec,
      durationError: durationSec <= 0,
      season: parsedEp.season,
      episodeNumber: parsedEp.episodeNumber,
    };
  });
}

export async function pickDesktopFolderPath(): Promise<string | null> {
  const desktop = (
    window as unknown as {
      canalflowDesktop?: {
        pickFolderPath?: () => Promise<string | null>;
      };
    }
  ).canalflowDesktop;
  if (!desktop?.pickFolderPath) return null;
  return desktop.pickFolderPath();
}

export interface DailyInspectionUpdate {
  id: string;
  filePath: string;
  durationSec: number;
  durationError?: boolean;
  changed: boolean;
}

export async function inspectAndMeasureDailyMedia(
  targets: { id: string; filePath: string; durationSec: number; dailyWatchFolder?: string }[]
): Promise<DailyInspectionUpdate[]> {
  if (targets.length === 0) return [];
  const desktop = (
    window as unknown as {
      canalflowDesktop?: {
        inspectDailyTargets?: (
          items: { id: string; filePath: string; dailyWatchFolder?: string }[]
        ) => Promise<
          {
            id: string;
            exists: boolean;
            resolvedFilePath?: string;
            fileName?: string;
            previewUrl?: string;
            durationSec?: number;
            mtimeMs?: number;
          }[]
        >;
      };
    }
  ).canalflowDesktop;

  if (!desktop?.inspectDailyTargets) {
    return [];
  }

  const inspected = await desktop.inspectDailyTargets(
    targets.map((t) => ({
      id: t.id,
      filePath: t.filePath,
      dailyWatchFolder: t.dailyWatchFolder || '',
    }))
  );

  const updates: DailyInspectionUpdate[] = [];
  for (const res of inspected) {
    if (!res.exists || !res.resolvedFilePath || !res.previewUrl) continue;
    const prev = targets.find((t) => t.id === res.id);
    if (!prev) continue;
    const probed =
      typeof res.durationSec === 'number' && Number.isFinite(res.durationSec) && res.durationSec > 0
        ? Math.round(res.durationSec)
        : 0;
    const measuredDuration = probed > 0 ? probed : await readMediaDurationFromUrl(res.previewUrl, false);
    const effectiveDuration = measuredDuration > 0 ? measuredDuration : prev.durationSec;
    const changed =
      res.resolvedFilePath !== prev.filePath ||
      (measuredDuration > 0 && Math.abs(measuredDuration - prev.durationSec) >= 1);
    updates.push({
      id: res.id,
      filePath: res.resolvedFilePath,
      durationSec: Math.max(1, effectiveDuration),
      durationError: measuredDuration <= 0,
      changed,
    });
  }

  return updates;
}

export interface FolderScanResult {
  folderName: string;
  files: ScannedMediaFile[];
}

export async function scanDesktopFolderWithMeta(): Promise<FolderScanResult | null> {
  const files = await scanFromDesktopDialog('folder');
  if (files.length === 0) return null;
  const firstPath = files[0].filePath;
  const parts = firstPath.split(/[/\\]/).filter(Boolean);
  const folderName = parts.length >= 2 ? parts[parts.length - 2] : 'Carpeta Media';
  return { folderName, files };
}

export async function scanBrowserFolderFiles(
  fileList: FileList,
  baseFolderPrefix = 'C:\\vMixMedia\\'
): Promise<FolderScanResult | null> {
  const rawFiles = Array.from(fileList).filter((f) =>
    /\.(mp4|mov|mkv|avi|ts|m4v|webm|wmv|flv|mpg|mpeg|mp3|wav|aac|ogg|flac)$/i.test(f.name) ||
    f.type.startsWith('video/') ||
    f.type.startsWith('audio/')
  );
  if (rawFiles.length === 0) return null;

  rawFiles.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const rel = (rawFiles[0] as File & { webkitRelativePath?: string }).webkitRelativePath || '';
  const folderName = rel.includes('/') ? rel.split('/')[0] : 'Carpeta Importada';

  const prefixClean =
    baseFolderPrefix.endsWith('\\') || baseFolderPrefix.endsWith('/')
      ? baseFolderPrefix
      : `${baseFolderPrefix}\\`;

  const scanned = await mapWithConcurrency(rawFiles, 6, async (file, i) => {
    const objectUrl = URL.createObjectURL(file);
    const durationSec = await readMediaDurationFromUrl(objectUrl, true);
    const parsedEp = parseEpisodeMetadata(file.name, i);
    const subPath = rel
      ? ((file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name).replace(
          /\//g,
          '\\'
        )
      : file.name;
    return {
      title: cleanTitleFromFilename(file.name),
      filePath: `${prefixClean}${subPath}`,
      durationSec,
      durationError: durationSec <= 0,
      season: parsedEp.season,
      episodeNumber: parsedEp.episodeNumber,
    };
  });

  return { folderName, files: scanned };
}


