import { ScheduleDay, VmixConfig, VmixTransitionType } from '../types/broadcast';

export interface VmixTitleField {
  index: number;
  name: string;
  value: string;
}

export interface VmixInputInfo {
  key: string;
  number: number;
  type: string;
  title: string;
  state: string;
  positionMs: number;
  durationMs: number;
  muted?: boolean;
  textFields?: VmixTitleField[];
}

export interface VmixStatusResponse {
  connected: boolean;
  version?: string;
  activeInput?: number;
  previewInput?: number;
  overlays?: Record<number, number>;
  inputs: VmixInputInfo[];
  error?: string;
}

export function buildVmixEndpoint(config: VmixConfig, query: Record<string, string | number>): string {
  const params = new URLSearchParams();
  Object.entries(query).forEach(([k, v]) => {
    params.set(k, String(v));
  });

  if (config.connectionMode === 'bridge') {
    const base = (config.bridgeUrl || 'http://127.0.0.1:8090').replace(/\/+$/, '');
    params.set('_targetHost', config.host);
    params.set('_targetPort', String(config.port));
    return `${base}/vmix?${params.toString()}`;
  }

  return `http://${config.host}:${config.port}/api/?${params.toString()}`;
}

export async function fetchVmixStatus(config: VmixConfig): Promise<VmixStatusResponse> {
  if (config.connectionMode === 'simulator') {
    return {
      connected: true,
      version: 'vMix 27 (Simulador Local)',
      activeInput: 1,
      previewInput: 2,
      inputs: [],
    };
  }

  try {
    const url = buildVmixEndpoint(config, {});
    const res = await fetch(url, { method: 'GET', signal: AbortSignal.timeout(3000) });
    if (!res.ok) {
      return { connected: false, inputs: [], error: `HTTP ${res.status}` };
    }
    const xmlText = await res.text();
    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlText, 'application/xml');
    const vmixEl = doc.querySelector('vmix');
    if (!vmixEl) {
      return { connected: false, inputs: [], error: 'Respuesta XML inválida de vMix' };
    }

    const version = doc.querySelector('vmix > version')?.textContent || 'vMix';
    const activeInput = Number(doc.querySelector('vmix > active')?.textContent || 1);
    const previewInput = Number(doc.querySelector('vmix > preview')?.textContent || 2);
    const inputEls = Array.from(doc.querySelectorAll('vmix > inputs > input'));

    const inputs: VmixInputInfo[] = inputEls.map((el) => {
      const textFields: VmixTitleField[] = Array.from(el.querySelectorAll('text'))
        .map((tEl, fallbackIdx) => ({
          index: Number(tEl.getAttribute('index') ?? fallbackIdx),
          name: (tEl.getAttribute('name') || '').trim(),
          value: (tEl.textContent || '').trim(),
        }))
        .filter((f) => Boolean(f.name) || Number.isFinite(f.index));

      return {
        key: el.getAttribute('key') || '',
        number: Number(el.getAttribute('number') || 0),
        type: el.getAttribute('type') || 'Video',
        title: el.getAttribute('title') || el.textContent || 'Sin título',
        state: el.getAttribute('state') || 'Paused',
        positionMs: Number(el.getAttribute('position') || 0),
        durationMs: Number(el.getAttribute('duration') || 0),
        muted: (el.getAttribute('muted') || '').toLowerCase() === 'true',
        textFields: textFields.length > 0 ? textFields : undefined,
      };
    });

    const overlays: Record<number, number> = {};
    const overlayEls = Array.from(doc.querySelectorAll('vmix > overlays > overlay'));
    overlayEls.forEach((el) => {
      const ch = Number(el.getAttribute('number') || 0);
      const inpNum = Number((el.textContent || '').trim() || 0);
      if (ch >= 1 && ch <= 8 && inpNum > 0) {
        overlays[ch] = inpNum;
      }
    });

    return {
      connected: true,
      version,
      activeInput,
      previewInput,
      overlays,
      inputs,
    };
  } catch (err) {
    return {
      connected: false,
      inputs: [],
      error: err instanceof Error ? err.message : 'No se pudo conectar con vMix',
    };
  }
}

export async function sendVmixCommand(
  config: VmixConfig,
  fn: string,
  params: Record<string, string | number> = {}
): Promise<{ ok: boolean; detail: string }> {
  if (config.connectionMode === 'simulator') {
    return {
      ok: true,
      detail: `Simulado -> Function=${fn} ${Object.entries(params)
        .map(([k, v]) => `${k}=${v}`)
        .join(' ')}`.trim(),
    };
  }

  try {
    const url = buildVmixEndpoint(config, { Function: fn, ...params });
    const res = await fetch(url, { method: 'GET', signal: AbortSignal.timeout(3500) });
    const bodyText = await res.text().catch(() => '');
    const cleanBody = bodyText.replace(/\s+/g, ' ').trim();
    if (!res.ok) {
      return {
        ok: false,
        detail: cleanBody
          ? `Error vMix (${res.status}): ${cleanBody.slice(0, 140)}`
          : `Error HTTP ${res.status} al ejecutar ${fn}`,
      };
    }
    if (cleanBody && /\b(error|not found|invalid|exception)\b/i.test(cleanBody)) {
      return {
        ok: false,
        detail: `vMix rechazó ${fn}: ${cleanBody.slice(0, 140)}`,
      };
    }
    return {
      ok: true,
      detail: cleanBody ? `vMix OK: ${fn} (${cleanBody.slice(0, 60)})` : `vMix OK: ${fn}`,
    };
  } catch (err) {
    return {
      ok: false,
      detail: err instanceof Error ? err.message : `Fallo de red en ${fn}`,
    };
  }
}

export function getTransitionFunctionName(transition: VmixTransitionType): string {
  switch (transition) {
    case 'Fade':
      return 'Fade';
    case 'Merge':
      return 'Merge';
    case 'Wipe':
      return 'Wipe';
    case 'Cut':
    default:
      return 'CutDirect';
  }
}

export interface EnsureVmixInputResult {
  ok: boolean;
  targetInput: string;
  inputNumber?: number;
  isManagedInput: boolean;
  resolvedInVmix?: boolean;
  detail: string;
}

const AUDIO_EXTENSIONS_RE = /\.(mp3|wav|aac|ogg|flac)$/i;
const MEDIA_PATH_RE = /\.(mp4|mov|mkv|avi|ts|m4v|webm|wmv|flv|mpg|mpeg|mp3|wav|aac|ogg|flac)$/i;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function ensureVmixInputLoaded(
  config: VmixConfig,
  inputName: string,
  filePath: string,
  knownInputs: VmixInputInfo[]
): Promise<EnsureVmixInputResult> {
  const targetName = inputName.trim();
  const cleanPath = filePath.trim();
  const isMediaFilePath = Boolean(
    cleanPath && (MEDIA_PATH_RE.test(cleanPath) || cleanPath.includes('\\') || cleanPath.includes('/'))
  );

  if (config.connectionMode === 'simulator') {
    return {
      ok: true,
      targetInput: targetName || cleanPath.split(/[/\\]/).pop() || '1',
      isManagedInput: isMediaFilePath && config.autoLoadInputs,
      resolvedInVmix: true,
      detail: `Simulador listo (${cleanPath || targetName || '1'})`,
    };
  }

  // If autoLoadInputs is off or no media file path is provided, resolve an existing studio input
  if (!config.autoLoadInputs || !isMediaFilePath) {
    const existing = knownInputs.find(
      (inp) =>
        (targetName && inp.title.toLowerCase() === targetName.toLowerCase()) ||
        (targetName && String(inp.number) === targetName)
    );
    if (existing) {
      return {
        ok: true,
        targetInput: existing.key || String(existing.number),
        inputNumber: existing.number,
        isManagedInput: false,
        resolvedInVmix: true,
        detail: `Usando input existente #${existing.number} (${existing.title})`,
      };
    }
    return {
      ok: true,
      targetInput: targetName || '1',
      isManagedInput: false,
      resolvedInVmix: false,
      detail: `Usando input configurado (${targetName || '1'})`,
    };
  }

  // Snapshot inputs right before AddInput so we can locate the exact newly created GUID key
  const beforeStatus = await fetchVmixStatus(config);
  const beforeKeys = new Set(
    (beforeStatus.connected ? beforeStatus.inputs : knownInputs).map((i) => i.key).filter(Boolean)
  );

  const inputTypePrefix = AUDIO_EXTENSIONS_RE.test(cleanPath) ? 'AudioFile' : 'Video';
  const res = await sendVmixCommand(config, 'AddInput', {
    Value: `${inputTypePrefix}|${cleanPath}`,
  });

  if (!res.ok) {
    return {
      ok: false,
      targetInput: targetName || '1',
      isManagedInput: false,
      resolvedInVmix: false,
      detail: res.detail,
    };
  }

  const fileName = (cleanPath.split(/[/\\]/).pop() || '').toLowerCase();
  const fileStem = fileName.replace(/\.[^.]+$/, '');
  let resolvedInput: VmixInputInfo | undefined;

  for (let attempt = 0; attempt < 8; attempt++) {
    await sleep(140);
    const afterStatus = await fetchVmixStatus(config);
    if (!afterStatus.connected) continue;

    // 1. Prefer an input whose GUID key did not exist prior to AddInput
    const newlyAdded = afterStatus.inputs.filter(
      (inp) =>
        inp.key &&
        !beforeKeys.has(inp.key) &&
        inp.number !== config.adInputNumber &&
        inp.number !== config.overlayInputNumber
    );
    if (newlyAdded.length > 0) {
      resolvedInput =
        newlyAdded.find(
          (inp) =>
            inp.title.toLowerCase() === fileName ||
            inp.title.toLowerCase().includes(fileStem)
        ) || newlyAdded[newlyAdded.length - 1];
      break;
    }

    // 2. Fallback: match by filename (take latest matching input)
    if (fileName) {
      const byName = afterStatus.inputs.filter(
        (inp) =>
          inp.title.toLowerCase() === fileName ||
          inp.title.toLowerCase() === fileStem
      );
      if (byName.length > 0) {
        resolvedInput = byName[byName.length - 1];
        break;
      }
    }
  }

  if (resolvedInput) {
    return {
      ok: true,
      targetInput: resolvedInput.key || String(resolvedInput.number),
      inputNumber: resolvedInput.number,
      isManagedInput: true,
      resolvedInVmix: true,
      detail: `Cargado Input #${resolvedInput.number} (${resolvedInput.title})`,
    };
  }

  return {
    ok: false,
    targetInput: fileName || targetName || '1',
    isManagedInput: false,
    resolvedInVmix: false,
    detail: `vMix no creó el input para "${cleanPath}" (verifica que la ruta exista en la PC de vMix).`,
  };
}

export async function removeVmixInput(
  config: VmixConfig,
  inputKeyOrNumber: string
): Promise<{ ok: boolean; detail: string }> {
  if (!inputKeyOrNumber) {
    return { ok: true, detail: 'Sin input previo que eliminar' };
  }
  return sendVmixCommand(config, 'RemoveInput', { Input: inputKeyOrNumber });
}

export async function loadAdPodIntoVmixList(
  config: VmixConfig,
  adInputNumber: number,
  filePaths: string[]
): Promise<{ ok: boolean; targetInput: string; usedVideoList: boolean; detail: string }> {
  const inputStr = String(adInputNumber);
  if (config.connectionMode === 'simulator') {
    return {
      ok: true,
      targetInput: inputStr,
      usedVideoList: true,
      detail: `Lista de tanda simulada (${filePaths.length} spots en Input #${inputStr})`,
    };
  }

  const status = await fetchVmixStatus(config);
  const existingList = status.connected
    ? status.inputs.find(
        (inp) =>
          inp.number === adInputNumber &&
          inp.type.toLowerCase().includes('list')
      )
    : undefined;

  if (!existingList) {
    return {
      ok: false,
      targetInput: inputStr,
      usedVideoList: false,
      detail: `Input #${inputStr} no es una VideoList en vMix; usando AddInput directo por spot.`,
    };
  }

  const listKey = existingList.key || String(existingList.number);
  if (!config.autoLoadInputs || filePaths.length === 0) {
    return {
      ok: true,
      targetInput: listKey,
      usedVideoList: true,
      detail: `Usando VideoList existente #${existingList.number} (${existingList.title})`,
    };
  }

  const clearRes = await sendVmixCommand(config, 'ListRemoveAll', { Input: listKey });
  if (!clearRes.ok) {
    return { ok: false, targetInput: listKey, usedVideoList: true, detail: clearRes.detail };
  }

  let loadedCount = 0;
  for (const fp of filePaths) {
    if (!fp.trim()) continue;
    const addRes = await sendVmixCommand(config, 'ListAdd', {
      Input: listKey,
      Value: fp.trim(),
    });
    if (addRes.ok) loadedCount++;
  }

  if (loadedCount === 0) {
    return {
      ok: false,
      targetInput: listKey,
      usedVideoList: true,
      detail: `ListAdd no pudo agregar ningún spot en Input #${existingList.number}.`,
    };
  }

  await sleep(160);
  return {
    ok: true,
    targetInput: listKey,
    usedVideoList: true,
    detail: `ListAdd cargó ${loadedCount}/${filePaths.length} spots en Input #${existingList.number}`,
  };
}

/**
 * Transitions targetInput onto vMix Program Output safely:
 * - Never calls Fade/Merge/Wipe if targetInput is ALREADY Active on Output (prevents swapping back to Preview/black)
 * - Seeks/Restarts cleanly before or right on switch
 * - Polls vMix XML after transition and issues CutDirect + Play if targetInput didn't land on Program or stayed paused
 */
export async function transitionAndEnsureOnAir(
  config: VmixConfig,
  targetInput: string,
  options: {
    startAtSec?: number;
    restartIfZero?: boolean;
    onCommand?: (fn: string, params: Record<string, string | number>, ok: boolean, detail: string) => void;
  } = {}
): Promise<{ ok: boolean; activeConfirmed: boolean }> {
  const { startAtSec = 0, restartIfZero = true, onCommand } = options;
  const transitionFn = getTransitionFunctionName(config.defaultTransition);

  const runCmd = async (fn: string, params: Record<string, string | number>) => {
    const res = await sendVmixCommand(config, fn, params);
    onCommand?.(fn, params, res.ok, res.detail);
    return res;
  };

  if (config.connectionMode === 'simulator') {
    if (startAtSec > 0) {
      await runCmd('SetPosition', { Input: targetInput, Value: Math.floor(startAtSec * 1000) });
    } else if (restartIfZero) {
      await runCmd('Restart', { Input: targetInput });
    }
    if (config.forceAudioOn !== false) {
      await runCmd('AudioOn', { Input: targetInput });
    }
    await runCmd(transitionFn, { Input: targetInput, Duration: config.transitionMs });
    await runCmd('Play', { Input: targetInput });
    return { ok: true, activeConfirmed: true };
  }

  // Check if targetInput is ALREADY active on Program Output to avoid toggling PGM/PVW with Fade
  let alreadyActive = false;
  const preStatus = await fetchVmixStatus(config);
  if (preStatus.connected && preStatus.activeInput) {
    const activeInp = preStatus.inputs.find((i) => i.number === preStatus.activeInput);
    if (
      activeInp &&
      (activeInp.key === targetInput || String(activeInp.number) === targetInput)
    ) {
      alreadyActive = true;
    }
  }

  if (startAtSec > 0) {
    await runCmd('SetPosition', {
      Input: targetInput,
      Value: Math.floor(startAtSec * 1000),
    });
  } else if (restartIfZero) {
    await runCmd('Restart', { Input: targetInput });
  }

  if (config.forceAudioOn !== false) {
    await runCmd('AudioOn', { Input: targetInput });
  }

  if (!alreadyActive) {
    await runCmd(transitionFn, {
      Input: targetInput,
      Duration: config.transitionMs,
    });
  }

  await runCmd('Play', { Input: targetInput });

  // Verify vMix really placed targetInput on Program Output (PGM) and it is Running
  const settleDelay = alreadyActive
    ? 180
    : Math.min(1200, Math.max(240, (config.transitionMs || 0) + 150));
  await sleep(settleDelay);

  const postStatus = await fetchVmixStatus(config);
  if (!postStatus.connected) {
    return { ok: false, activeConfirmed: false };
  }

  const matched = postStatus.inputs.find(
    (inp) => inp.key === targetInput || String(inp.number) === targetInput
  );

  if (!matched) {
    return { ok: false, activeConfirmed: false };
  }

  const confirmedInput = matched.key || String(matched.number);
  let activeConfirmed = postStatus.activeInput === matched.number;

  if (!activeConfirmed) {
    const cutRes = await runCmd('CutDirect', { Input: confirmedInput });
    activeConfirmed = cutRes.ok;
  }

  if (config.forceAudioOn !== false) {
    await runCmd('AudioOn', { Input: confirmedInput });
  }

  // If entering mid-video (startAtSec > 0), freshly loaded vMix inputs often ignore the first SetPosition.
  // Re-check actual positionMs and re-seek once so the video truly starts at the exact minute/second.
  if (startAtSec > 0) {
    const targetMs = Math.floor(startAtSec * 1000);
    const maxAllowedMs = matched.durationMs > 2000 ? matched.durationMs - 1000 : targetMs;
    const desiredMs = Math.min(targetMs, Math.max(0, maxAllowedMs));
    if (desiredMs >= 2000 && Math.abs((matched.positionMs || 0) - desiredMs) > 3500) {
      await runCmd('SetPosition', { Input: confirmedInput, Value: desiredMs });
      await runCmd('Play', { Input: confirmedInput });
    } else if (matched.state !== 'Running') {
      await runCmd('Play', { Input: confirmedInput });
    }
  } else if (matched.state !== 'Running') {
    await runCmd('Play', { Input: confirmedInput });
  }

  return { ok: true, activeConfirmed };
}

/**
 * Preloads the next block's video file into vMix and cues it onto Preview (PST)
 * so the subsequent transition fires instantly with 0 ms disk decoding delay.
 */
export async function preloadVmixInputToPreview(
  config: VmixConfig,
  inputName: string,
  filePath: string,
  knownInputs: VmixInputInfo[],
  onCommand?: (fn: string, params: Record<string, string | number>, ok: boolean, detail: string) => void
): Promise<EnsureVmixInputResult> {
  const loadRes = await ensureVmixInputLoaded(config, inputName, filePath, knownInputs);
  if (!loadRes.ok) {
    return loadRes;
  }

  if (config.connectionMode === 'simulator') {
    onCommand?.('PreviewInput', { Input: loadRes.targetInput }, true, `Pre-cargado en Preview (${loadRes.targetInput})`);
    return loadRes;
  }

  const prvRes = await sendVmixCommand(config, 'PreviewInput', { Input: loadRes.targetInput });
  onCommand?.('PreviewInput', { Input: loadRes.targetInput }, prvRes.ok, prvRes.detail);
  await sendVmixCommand(config, 'Restart', { Input: loadRes.targetInput });
  return loadRes;
}

/**
 * Switches vMix immediately to the emergency / station ID loop input so the
 * channel never goes black when a file fails to load or the rundown ends.
 */
export async function triggerEmergencyInput(
  config: VmixConfig,
  knownInputs: VmixInputInfo[],
  onCommand?: (fn: string, params: Record<string, string | number>, ok: boolean, detail: string) => void
): Promise<{ ok: boolean; targetInput: string; detail: string }> {
  const numStr = String(config.emergencyInputNumber || 6);
  const emergencyPath = (config.emergencyFilePath || '').trim();
  let targetInput = numStr;

  if (config.connectionMode === 'simulator') {
    onCommand?.('LoopOn', { Input: targetInput }, true, 'Simulado -> Cortinilla de emergencia en bucle');
    onCommand?.('CutDirect', { Input: targetInput }, true, 'Simulado -> Cortinilla Al Aire');
    return { ok: true, targetInput, detail: `Cortinilla de emergencia simulada (Input #${numStr})` };
  }

  const status = await fetchVmixStatus(config);
  const inputsList = status.connected ? status.inputs : knownInputs;
  const existing = inputsList.find((inp) => String(inp.number) === numStr);

  if (existing) {
    targetInput = existing.key || String(existing.number);
  } else if (emergencyPath) {
    const loadRes = await ensureVmixInputLoaded(config, 'Emergencia', emergencyPath, inputsList);
    if (loadRes.ok) {
      targetInput = loadRes.targetInput;
    } else {
      return { ok: false, targetInput: numStr, detail: loadRes.detail };
    }
  } else {
    return {
      ok: false,
      targetInput: numStr,
      detail: `No existe el Input de emergencia #${numStr} ni hay archivo de cortinilla configurado.`,
    };
  }

  const loopRes = await sendVmixCommand(config, 'LoopOn', { Input: targetInput });
  onCommand?.('LoopOn', { Input: targetInput }, loopRes.ok, loopRes.detail);
  if (config.forceAudioOn !== false) {
    const audRes = await sendVmixCommand(config, 'AudioOn', { Input: targetInput });
    onCommand?.('AudioOn', { Input: targetInput }, audRes.ok, audRes.detail);
  }
  const cutRes = await sendVmixCommand(config, 'CutDirect', { Input: targetInput });
  onCommand?.('CutDirect', { Input: targetInput }, cutRes.ok, cutRes.detail);
  const playRes = await sendVmixCommand(config, 'Play', { Input: targetInput });
  onCommand?.('Play', { Input: targetInput }, playRes.ok, playRes.detail);

  return {
    ok: cutRes.ok,
    targetInput,
    detail: cutRes.ok ? `Cortinilla de emergencia activa en Input ${targetInput}` : cutRes.detail,
  };
}

export async function setVmixInputVolume(
  config: VmixConfig,
  targetInput: string | number,
  volumePercent: number
): Promise<{ ok: boolean; detail: string }> {
  const clamped = Math.max(0, Math.min(100, Math.round(volumePercent)));
  return sendVmixCommand(config, 'SetVolume', {
    Input: targetInput,
    Value: clamped,
  });
}

export function doesVmixInputMatchTarget(
  input: VmixInputInfo | undefined,
  opts: {
    managedKey?: string | null;
    vmixInputName?: string;
    filePath?: string;
    liveInputRef?: string;
  }
): boolean {
  if (!input) return false;
  if (opts.managedKey && input.key && input.key === opts.managedKey) return true;

  const refCandidates = [opts.liveInputRef, opts.vmixInputName]
    .map((v) => (v || '').trim())
    .filter(Boolean);
  for (const ref of refCandidates) {
    if (String(input.number) === ref) return true;
    if (input.key && input.key.toLowerCase() === ref.toLowerCase()) return true;
    if (input.title && input.title.toLowerCase() === ref.toLowerCase()) return true;
  }

  if (opts.filePath) {
    const fileName = (opts.filePath.split(/[/\\]/).pop() || '').trim().toLowerCase();
    if (fileName && input.title) {
      const inpTitle = input.title.trim().toLowerCase();
      if (inpTitle === fileName || inpTitle.includes(fileName) || fileName.includes(inpTitle)) {
        return true;
      }
    }
  }

  return false;
}

export async function setVmixOverlayState(
  config: VmixConfig,
  visible: boolean,
  channelOverride?: number,
  inputOverride?: number | string
): Promise<{ ok: boolean; detail: string }> {
  const channel = Math.max(1, Math.min(8, channelOverride ?? config.overlayChannel ?? 1));
  const targetInput = inputOverride ?? config.overlayInputNumber ?? 5;
  const fn = visible ? `OverlayInput${channel}In` : `OverlayInput${channel}Out`;
  if (!visible) {
    return sendVmixCommand(config, fn);
  }
  return sendVmixCommand(config, fn, {
    Input: String(targetInput),
  });
}

export async function setVmixTitleText(
  config: VmixConfig,
  inputRef: number | string,
  selectedName: string,
  value: string,
  fallbackIndex?: number
): Promise<{ ok: boolean; detail: string }> {
  const field = selectedName.trim();
  if (!field && fallbackIndex === undefined) {
    return { ok: true, detail: 'Sin campo GT Title configurado' };
  }

  const primary = field
    ? await sendVmixCommand(config, 'SetText', {
        Input: String(inputRef),
        SelectedName: field,
        Value: value,
      })
    : { ok: false, detail: '' };

  if (primary.ok) return primary;

  // Retry toggling .Text suffix (some vMix XAML/GT versions expect "Titulo.Text" while others use "Titulo")
  if (field && config.connectionMode !== 'simulator') {
    const altField = field.toLowerCase().endsWith('.text')
      ? field.slice(0, -5)
      : `${field}.Text`;
    const altRes = await sendVmixCommand(config, 'SetText', {
      Input: String(inputRef),
      SelectedName: altField,
      Value: value,
    });
    if (altRes.ok) return altRes;
  }

  // Final fallback: try SelectedIndex if provided
  if (fallbackIndex !== undefined && fallbackIndex >= 0 && config.connectionMode !== 'simulator') {
    const idxRes = await sendVmixCommand(config, 'SetText', {
      Input: String(inputRef),
      SelectedIndex: fallbackIndex,
      Value: value,
    });
    if (idxRes.ok) return idxRes;
  }

  return primary;
}

function matchTitleField(
  fields: VmixTitleField[],
  preferred: string,
  kind: 'title' | 'subtitle',
  excludeIndex?: number
): VmixTitleField | undefined {
  const candidates = fields.filter((f) => f.index !== excludeIndex);
  if (candidates.length === 0) return undefined;

  const pref = preferred.trim().toLowerCase();
  if (pref) {
    const prefBase = pref.endsWith('.text') ? pref.slice(0, -5) : pref;
    const exact = candidates.find((f) => {
      const fn = f.name.toLowerCase();
      const fnBase = fn.endsWith('.text') ? fn.slice(0, -5) : fn;
      return fn === pref || fnBase === prefBase;
    });
    if (exact) return exact;
  }

  const re =
    kind === 'title'
      ? /titulo|title|headline|programa|nombre|name/i
      : /subtitulo|subtitle|hora|time|description|desc|detalle|linea2|line2/i;
  const byName = candidates.find(
    (f) => f.name && re.test(f.name) && !/etiqueta|label|badge/i.test(f.name)
  );
  if (byName) return byName;

  if (kind === 'title') {
    // Avoid index 0 when a 3-field title has Etiqueta / Titulo / Subtitulo
    if (candidates.length >= 3) {
      return candidates.find((f) => f.index === 1) || candidates[1];
    }
    return (
      candidates.find((f) => !/etiqueta|label/i.test(f.name)) ||
      candidates[0]
    );
  }

  if (fields.length >= 3) {
    return candidates.find((f) => f.index === 2) || candidates[candidates.length - 1];
  }
  return candidates.find((f) => !/etiqueta|label/i.test(f.name));
}

export interface ApplyVmixTitleTextsResult {
  ok: boolean;
  targetRef: string;
  inputFound: boolean;
  detectedFieldsCount: number;
  titleUsed?: string;
  subtitleUsed?: string;
  titleOk: boolean;
  subtitleOk: boolean;
  detail: string;
  inputs?: VmixInputInfo[];
  titleFieldVerified?: boolean;
}

/**
 * Resolves the real <text> fields reported by vMix XML for a Title/XAML/GT input
 * (since vMix returns HTTP 200 even when SetText SelectedName does not match),
 * then updates headline and subtitle using the exact field name or index.
 */
export async function applyVmixTitleTexts(
  config: VmixConfig,
  inputRef: number | string,
  opts: {
    preferredTitleField: string;
    preferredSubtitleField: string;
    headline: string;
    subtitle: string;
    knownInputs?: VmixInputInfo[];
    verifyAfterWrite?: boolean;
  }
): Promise<ApplyVmixTitleTextsResult> {
  const refStr = String(inputRef).trim();

  if (config.connectionMode === 'simulator') {
    const tField = opts.preferredTitleField.trim() || 'Titulo.Text';
    const sField = opts.preferredSubtitleField.trim() || 'Subtitulo.Text';
    const tRes = await setVmixTitleText(config, refStr, tField, opts.headline, 1);
    const sRes = await setVmixTitleText(config, refStr, sField, opts.subtitle, 2);
    return {
      ok: tRes.ok && sRes.ok,
      targetRef: refStr,
      inputFound: true,
      detectedFieldsCount: 2,
      titleUsed: tField,
      subtitleUsed: sField,
      titleOk: tRes.ok,
      subtitleOk: sRes.ok,
      detail: `Simulado: ${tField}="${opts.headline}"`,
    };
  }

  let inputs = opts.knownInputs || [];
  let matchedInput = inputs.find(
    (i) => String(i.number) === refStr || (i.key && i.key.toLowerCase() === refStr.toLowerCase())
  );

  // Refresh XML status if input or its textFields are not yet known
  if (!matchedInput || !matchedInput.textFields || matchedInput.textFields.length === 0) {
    const status = await fetchVmixStatus(config);
    if (status.connected) {
      inputs = status.inputs;
      matchedInput = inputs.find(
        (i) => String(i.number) === refStr || (i.key && i.key.toLowerCase() === refStr.toLowerCase())
      );
    }
  }

  const targetRef = matchedInput?.key || refStr;
  const fields = matchedInput?.textFields || [];

  const titleFieldObj = matchTitleField(fields, opts.preferredTitleField, 'title');
  const subtitleFieldObj = matchTitleField(
    fields,
    opts.preferredSubtitleField,
    'subtitle',
    titleFieldObj?.index
  );

  const sendField = async (
    fieldObj: VmixTitleField | undefined,
    fallbackName: string,
    fallbackIdx: number,
    value: string
  ): Promise<{ ok: boolean; used: string; detail: string }> => {
    if (fieldObj) {
      if (fieldObj.name) {
        const byName = await sendVmixCommand(config, 'SetText', {
          Input: targetRef,
          SelectedName: fieldObj.name,
          Value: value,
        });
        if (byName.ok) return { ok: true, used: fieldObj.name, detail: byName.detail };
      }
      const byIdx = await sendVmixCommand(config, 'SetText', {
        Input: targetRef,
        SelectedIndex: fieldObj.index,
        Value: value,
      });
      return {
        ok: byIdx.ok,
        used: `index:${fieldObj.index}`,
        detail: byIdx.detail,
      };
    }

    // Input had no listed <text> fields in XML: still try best-effort name & index
    const nameToTry = fallbackName.trim() || (fallbackIdx === 1 ? 'Titulo.Text' : 'Subtitulo.Text');
    const res = await setVmixTitleText(config, targetRef, nameToTry, value, fallbackIdx);
    return { ok: res.ok, used: nameToTry, detail: res.detail };
  };

  const tOut = await sendField(
    titleFieldObj,
    opts.preferredTitleField,
    1,
    opts.headline
  );
  const sOut =
    opts.subtitle !== undefined && (subtitleFieldObj || opts.preferredSubtitleField.trim() || fields.length >= 2)
      ? await sendField(subtitleFieldObj, opts.preferredSubtitleField, 2, opts.subtitle)
      : { ok: true, used: '', detail: 'Sin campo subtítulo' };

  let titleFieldVerified: boolean | undefined;
  let updatedInputs = inputs;
  if (opts.verifyAfterWrite && matchedInput) {
    await sleep(110);
    const verifyStatus = await fetchVmixStatus(config);
    if (verifyStatus.connected) {
      updatedInputs = verifyStatus.inputs;
      const vInp = verifyStatus.inputs.find(
        (i) => i.key === matchedInput?.key || String(i.number) === refStr
      );
      if (vInp?.textFields && vInp.textFields.length > 0) {
        const expected = opts.headline.trim().toLowerCase();
        titleFieldVerified = vInp.textFields.some(
          (f) => f.value.trim().toLowerCase() === expected
        );
      }
    }
  }

  return {
    ok: tOut.ok && sOut.ok,
    targetRef,
    inputFound: Boolean(matchedInput),
    detectedFieldsCount: fields.length,
    titleUsed: tOut.used,
    subtitleUsed: sOut.used || undefined,
    titleOk: tOut.ok,
    subtitleOk: sOut.ok,
    detail: !matchedInput
      ? `No se encontró el Input #${refStr} en vMix.`
      : fields.length === 0
      ? `Input #${matchedInput.number} (${matchedInput.type}) no expone campos de texto editables en vMix.`
      : titleFieldVerified === false
      ? `Se envió "${opts.headline}" a ${tOut.used}, pero vMix sigue mostrando otro texto.`
      : `Texto actualizado (${tOut.used}${sOut.used ? `, ${sOut.used}` : ''}).`,
    inputs: updatedInputs,
    titleFieldVerified,
  };
}

/**
 * Adds a Web Browser Input directly inside vMix pointing at the transparent
 * overlay URL and returns the newly assigned input number.
 */
export async function addVmixBrowserInput(
  config: VmixConfig,
  overlayUrl: string
): Promise<{ ok: boolean; inputNumber?: number; detail: string }> {
  if (config.connectionMode === 'simulator') {
    return {
      ok: false,
      detail: 'Estás en modo Simulador. Conecta vMix real (Puente local o Directo) para crear el Input.',
    };
  }
  const beforeStatus = await fetchVmixStatus(config);
  if (!beforeStatus.connected) {
    return {
      ok: false,
      detail: `No hay conexión con vMix (${beforeStatus.error || 'sin respuesta'}).`,
    };
  }
  const beforeKeys = new Set(beforeStatus.inputs.map((i) => i.key).filter(Boolean));
  const res = await sendVmixCommand(config, 'AddInput', {
    Value: `Browser|${overlayUrl}`,
  });
  if (!res.ok) {
    return { ok: false, detail: res.detail };
  }

  for (let attempt = 0; attempt < 8; attempt++) {
    await sleep(180);
    const afterStatus = await fetchVmixStatus(config);
    if (!afterStatus.connected) continue;
    const created =
      afterStatus.inputs.find((inp) => inp.key && !beforeKeys.has(inp.key)) ||
      afterStatus.inputs.find(
        (inp) =>
          inp.type.toLowerCase().includes('browser') &&
          inp.title.toLowerCase().includes('overlay')
      );
    if (created && created.number > 0) {
      return {
        ok: true,
        inputNumber: created.number,
        detail: `Web Browser Input creado en vMix como Input #${created.number}`,
      };
    }
  }
  return {
    ok: true,
    detail: 'Comando enviado a vMix. Revisa la lista de inputs y selecciona el número creado.',
  };
}

/**
 * Adds a local native vMix XAML Title or transparent RGBA Image input and
 * returns the newly assigned input number.
 */
export async function addVmixLocalAssetInput(
  config: VmixConfig,
  assetType: 'Xaml' | 'Image',
  filePath: string
): Promise<{ ok: boolean; inputNumber?: number; detail: string }> {
  if (config.connectionMode === 'simulator') {
    return {
      ok: false,
      detail: 'Estás en modo Simulador. Conecta vMix real (Puente local) para crear el Input.',
    };
  }
  const beforeStatus = await fetchVmixStatus(config);
  if (!beforeStatus.connected) {
    return {
      ok: false,
      detail: `No hay conexión con vMix (${beforeStatus.error || 'sin respuesta'}).`,
    };
  }
  const beforeKeys = new Set(beforeStatus.inputs.map((i) => i.key).filter(Boolean));
  const res = await sendVmixCommand(config, 'AddInput', {
    Value: `${assetType}|${filePath}`,
  });
  if (!res.ok) {
    return { ok: false, detail: res.detail };
  }

  const fileName = (filePath.split(/[/\\]/).pop() || '').toLowerCase();
  for (let attempt = 0; attempt < 8; attempt++) {
    await sleep(180);
    const afterStatus = await fetchVmixStatus(config);
    if (!afterStatus.connected) continue;
    const created =
      afterStatus.inputs.find((inp) => inp.key && !beforeKeys.has(inp.key)) ||
      (fileName
        ? afterStatus.inputs.find((inp) => inp.title.toLowerCase().includes(fileName))
        : undefined);
    if (created && created.number > 0) {
      return {
        ok: true,
        inputNumber: created.number,
        detail: `${assetType === 'Xaml' ? 'Título XAML' : 'Imagen PNG'} creado en vMix como Input #${created.number}`,
      };
    }
  }
  return {
    ok: true,
    detail: `Comando AddInput(${assetType}) enviado a vMix. Pulsa "Leer inputs vMix" para seleccionarlo.`,
  };
}

/** Replaces an existing vMix Image Input file in place (zero black background). */
export async function setVmixInputImage(
  config: VmixConfig,
  inputRef: number | string,
  filePath: string
): Promise<{ ok: boolean; detail: string }> {
  return sendVmixCommand(config, 'SetImage', {
    Input: String(inputRef),
    Value: filePath,
  });
}

/** Forces a vMix Web Browser Input to navigate to url and reload cleanly. */
export async function reloadVmixBrowserInput(
  config: VmixConfig,
  inputRef: number | string,
  url: string
): Promise<{ ok: boolean; detail: string }> {
  const navRes = await sendVmixCommand(config, 'BrowserNavigate', {
    Input: String(inputRef),
    Value: url,
  });
  if (!navRes.ok) return navRes;
  await sleep(150);
  return sendVmixCommand(config, 'BrowserReload', {
    Input: String(inputRef),
  });
}

export interface BannerStatePayload {
  visible: boolean;
  mode: 'now' | 'music' | 'next';
  label: string;
  title: string;
  sub: string;
  position: 'bottom-left' | 'bottom-right' | 'top-left' | 'top-right';
}

/**
 * Returns the persistent URL for vMix's single transparent Web Browser Input.
 * In bridge mode (Electron .exe or vmix-bridge.mjs) it points to the instant,
 * offline local bridge endpoint (/banner). In direct web mode it points to ?banner=1.
 */
export function getVmixBannerUrl(config: VmixConfig): string {
  if (config.connectionMode === 'bridge') {
    const base = (config.bridgeUrl || 'http://127.0.0.1:8090').replace(/\/+$/, '');
    return `${base}/banner`;
  }
  if (typeof window !== 'undefined') {
    const cleanPath = window.location.pathname || '/';
    return `${window.location.origin}${cleanPath}?banner=1`;
  }
  return 'http://127.0.0.1:8090/banner';
}

function buildWebBannerNavigateUrl(payload: BannerStatePayload): string {
  const origin =
    typeof window !== 'undefined' ? window.location.origin : 'https://josejuliangarcia434-coder.github.io';
  const cleanPath = typeof window !== 'undefined' ? window.location.pathname || '/' : '/Automatizador/';
  const params = new URLSearchParams({
    banner: '1',
    show: payload.visible ? '1' : '0',
    mode: payload.mode,
    pos: payload.position,
    label: payload.label,
    title: payload.title,
    sub: payload.sub,
  });
  return `${origin}${cleanPath}?${params.toString()}`;
}

/**
 * Updates the transparent Web Browser banner instantaneously with zero flicker
 * via the local bridge API. Automatically detects outdated bridges (without /api/banner)
 * and falls back cleanly to BrowserNavigate (?banner=1) so the text always renders in vMix.
 */
export async function pushVmixBannerState(
  config: VmixConfig,
  inputRef: number | string,
  payload: BannerStatePayload
): Promise<{ ok: boolean; detail: string }> {
  if (config.connectionMode === 'simulator') {
    return {
      ok: true,
      detail: payload.visible
        ? `Banner simulado: ${payload.label} — ${payload.title}`
        : 'Banner simulado: oculto',
    };
  }

  if (config.connectionMode === 'bridge') {
    const base = (config.bridgeUrl || 'http://127.0.0.1:8090').replace(/\/+$/, '');
    // 1. Try POST /api/banner and verify response actually contains updatedAt (proves bridge supports banner)
    try {
      const res = await fetch(`${base}/api/banner`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(2200),
      });
      if (res.ok) {
        const json = (await res.json().catch(() => null)) as { updatedAt?: number } | null;
        if (json && typeof json.updatedAt === 'number') {
          return {
            ok: true,
            detail: payload.visible
              ? `Banner actualizado: ${payload.label} — ${payload.title}`
              : 'Banner ocultado',
          };
        }
      }
    } catch {
      // Try simple GET /api/banner/set below (no CORS preflight)
    }

    // 2. Fallback GET /api/banner/set (avoids CORS preflight)
    try {
      const qs = new URLSearchParams({
        show: payload.visible ? '1' : '0',
        mode: payload.mode,
        pos: payload.position,
        label: payload.label,
        title: payload.title,
        sub: payload.sub,
      });
      const getRes = await fetch(`${base}/api/banner/set?${qs.toString()}`, {
        method: 'GET',
        signal: AbortSignal.timeout(2200),
      });
      if (getRes.ok) {
        const json = (await getRes.json().catch(() => null)) as { state?: { updatedAt?: number } } | null;
        if (json && json.state && typeof json.state.updatedAt === 'number') {
          return {
            ok: true,
            detail: payload.visible
              ? `Banner actualizado: ${payload.label} — ${payload.title}`
              : 'Banner ocultado',
          };
        }
      }
    } catch {
      // Bridge doesn't expose /api/banner yet — fall through to BrowserNavigate below
    }

    // 3. Final fallback for older vmix-bridge.mjs / .exe: drive vMix Browser directly via ?banner=1 URL
    const navUrl = buildWebBannerNavigateUrl(payload);
    const navRes = await sendVmixCommand(config, 'BrowserNavigate', {
      Input: String(inputRef),
      Value: navUrl,
    });
    return {
      ok: navRes.ok,
      detail: navRes.ok
        ? `Banner enviado directo por URL (puente sin /api/banner): ${payload.label} — ${payload.title}`
        : navRes.detail,
    };
  }

  // Direct web mode: encode state in ?banner=1 query params via BrowserNavigate
  return sendVmixCommand(config, 'BrowserNavigate', {
    Input: String(inputRef),
    Value: buildWebBannerNavigateUrl(payload),
  });
}

/**
 * Saves a base64 RGBA PNG banner locally using alternating A/B filenames
 * (via Electron IPC when running as desktop app, or via local bridge POST /api/banner-image).
 * Zero Chromium/CEF usage inside vMix — never interferes with overlays.uno.
 */
export async function saveBannerPngDataUrl(
  config: VmixConfig,
  dataUrl: string
): Promise<{ ok: boolean; filePath?: string; detail: string }> {
  if (config.connectionMode === 'simulator') {
    return { ok: true, filePath: 'canalflow_banner_sim.png', detail: 'PNG simulado listo' };
  }

  const desktop = (
    typeof window !== 'undefined'
      ? (window as unknown as {
          canalflowDesktop?: {
            saveBannerPng?: (url: string) => Promise<{ ok: boolean; filePath?: string; error?: string }>;
          };
        }).canalflowDesktop
      : undefined
  );

  if (desktop?.saveBannerPng) {
    try {
      const res = await desktop.saveBannerPng(dataUrl);
      if (res.ok && res.filePath) {
        return { ok: true, filePath: res.filePath, detail: `PNG guardado: ${res.filePath}` };
      }
      return { ok: false, detail: res.error || 'No se pudo guardar el PNG en la PC.' };
    } catch (err) {
      return {
        ok: false,
        detail: err instanceof Error ? err.message : 'Error guardando PNG local',
      };
    }
  }

  if (config.connectionMode === 'bridge') {
    const base = (config.bridgeUrl || 'http://127.0.0.1:8090').replace(/\/+$/, '');
    try {
      const res = await fetch(`${base}/api/banner-image`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dataUrl }),
        signal: AbortSignal.timeout(4000),
      });
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        filePath?: string;
        error?: string;
      } | null;
      if (res.ok && json?.ok && json.filePath) {
        return { ok: true, filePath: json.filePath, detail: `PNG guardado: ${json.filePath}` };
      }
      return {
        ok: false,
        detail:
          json?.error ||
          'Tu puente local es anterior y no tiene /api/banner-image. Actualiza vmix-bridge.mjs o recompila el ejecutable.',
      };
    } catch (err) {
      return {
        ok: false,
        detail:
          err instanceof Error
            ? `No se pudo enviar el PNG al puente local: ${err.message}`
            : 'No se pudo enviar el PNG al puente local',
      };
    }
  }

  return {
    ok: false,
    detail:
      'Para usar Banner PNG automático en vMix, usa la app de escritorio (.exe) o activa el modo Puente local (vmix-bridge.mjs).',
  };
}

export async function createVmixBannerPngInput(
  config: VmixConfig,
  dataUrl: string
): Promise<{ ok: boolean; inputNumber?: number; filePath?: string; detail: string }> {
  const saved = await saveBannerPngDataUrl(config, dataUrl);
  if (!saved.ok || !saved.filePath) {
    return { ok: false, detail: saved.detail };
  }
  const addRes = await addVmixLocalAssetInput(config, 'Image', saved.filePath);
  return { ...addRes, filePath: saved.filePath };
}

export async function updateVmixBannerPngInput(
  config: VmixConfig,
  inputRef: number | string,
  dataUrl: string
): Promise<{ ok: boolean; filePath?: string; detail: string }> {
  const saved = await saveBannerPngDataUrl(config, dataUrl);
  if (!saved.ok || !saved.filePath) {
    return { ok: false, detail: saved.detail };
  }
  const setRes = await setVmixInputImage(config, inputRef, saved.filePath);
  return { ok: setRes.ok, filePath: saved.filePath, detail: setRes.detail };
}

/**
 * Generates a Windows startup batch script (.bat) for operators running via
 * web browser + vmix-bridge.mjs so vMix, the bridge, and CanalFlow start on boot.
 */
export function generateWindowsStartupBat(appUrl: string): string {
  return [
    '@echo off',
    'title CanalFlow vMix - Inicio Automatico',
    'echo Iniciando puente local vMix y abriendo CanalFlow...',
    'cd /d "%~dp0"',
    'timeout /t 8 /nobreak >nul',
    'if exist "vmix-bridge.mjs" (',
    '  start "CanalFlow vMix Bridge" /min node vmix-bridge.mjs',
    ')',
    'timeout /t 2 /nobreak >nul',
    `start "" "${appUrl}"`,
    'exit',
    '',
  ].join('\r\n');
}

/**
 * Generates a lightweight zero-dependency Node.js local proxy bridge so the
 * browser can command vMix on 127.0.0.1:8088 or LAN without CORS/mixed-content blocks.
 */
export function generateVmixBridgeScript(): string {
  return `// Puente Local vMix para CanalFlow (Node.js 18+)
// Ejecutar en la PC con vMix: node vmix-bridge.mjs
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BRIDGE_PORT = 8090;
let bannerPngSlot = 0;

function saveBannerPng(dataUrl) {
  const raw = String(dataUrl || '');
  const prefix = 'data:image/png;base64,';
  if (!raw.startsWith(prefix)) return { ok: false, error: 'Formato PNG inválido' };
  const b64 = raw.slice(prefix.length);
  if (!b64 || b64.length > 6 * 1024 * 1024) return { ok: false, error: 'Imagen fuera de límite' };
  const buf = Buffer.from(b64, 'base64');
  if (buf.length < 8 || buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47) {
    return { ok: false, error: 'Firma PNG inválida' };
  }
  const dir = path.join(os.tmpdir(), 'canalflow-banners');
  fs.mkdirSync(dir, { recursive: true });
  bannerPngSlot = (bannerPngSlot + 1) % 2;
  const filePath = path.join(dir, bannerPngSlot === 0 ? 'canalflow_banner_a.png' : 'canalflow_banner_b.png');
  fs.writeFileSync(filePath, buf);
  return { ok: true, filePath };
}

let bannerState = {
  visible: false,
  mode: 'now',
  label: 'ESTÁS VIENDO',
  title: '',
  sub: '',
  position: 'bottom-left',
  updatedAt: 0,
};

function sanitizeBanner(input) {
  const src = input && typeof input === 'object' ? input : {};
  const mode = src.mode === 'music' || src.mode === 'next' ? src.mode : 'now';
  const position =
    src.position === 'bottom-right' || src.position === 'top-left' || src.position === 'top-right'
      ? src.position
      : 'bottom-left';
  return {
    visible: Boolean(src.visible),
    mode,
    label: String(src.label || (mode === 'next' ? 'A CONTINUACIÓN' : 'ESTÁS VIENDO')).slice(0, 60),
    title: String(src.title || '').slice(0, 140),
    sub: String(src.sub || '').slice(0, 120),
    position,
    updatedAt: Date.now(),
  };
}

let graphicsState = {
  accentColor: '#f59e0b',
  lowerThird: { visible: false, mode: 'now', label: 'ESTÁS VIENDO', title: '', sub: '', position: 'bottom-left', offsetX: 56, offsetY: 82, scale: 1 },
  clock: { visible: false, showSeconds: false, showDate: true, hour12: false, position: 'top-right', offsetX: 48, offsetY: 40, scale: 1 },
  weather: { visible: false, city: '', lat: null, lon: null, unit: 'C', position: 'top-right', offsetX: 250, offsetY: 40, scale: 1 },
  ticker: { visible: false, badge: 'NOTICIAS', speedSec: 60, feeds: [], customMessages: [], position: 'bottom', offsetY: 0 },
  updatedAt: 0,
};
const graphicsSseClients = new Set();

function sanitizePos(v, fb) {
  return v === 'bottom-left' || v === 'bottom-right' || v === 'top-left' || v === 'top-right' ? v : fb;
}
function clampGNum(v, min, max, fb) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fb;
}
function clampGScale(v) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0.55, Math.min(1.6, Number(n.toFixed(2)))) : 1;
}

function sanitizeGraphics(input) {
  const src = input && typeof input === 'object' ? input : {};
  const lt = src.lowerThird && typeof src.lowerThird === 'object' ? src.lowerThird : {};
  const ck = src.clock && typeof src.clock === 'object' ? src.clock : {};
  const wt = src.weather && typeof src.weather === 'object' ? src.weather : {};
  const tk = src.ticker && typeof src.ticker === 'object' ? src.ticker : {};
  const allowedModes = new Set(['now', 'music', 'next', 'live', 'prayer', 'alert']);
  const mode = allowedModes.has(lt.mode) ? lt.mode : 'now';
  return {
    accentColor: typeof src.accentColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(src.accentColor) ? src.accentColor : '#f59e0b',
    lowerThird: {
      visible: Boolean(lt.visible),
      mode,
      label: String(lt.label || (mode === 'next' ? 'A CONTINUACIÓN' : 'ESTÁS VIENDO')).slice(0, 60),
      title: String(lt.title || '').slice(0, 140),
      sub: String(lt.sub || '').slice(0, 120),
      position: sanitizePos(lt.position, 'bottom-left'),
      offsetX: clampGNum(lt.offsetX, 0, 1500, 56),
      offsetY: clampGNum(lt.offsetY, 0, 920, 82),
      scale: clampGScale(lt.scale),
    },
    clock: {
      visible: Boolean(ck.visible),
      showSeconds: Boolean(ck.showSeconds),
      showDate: ck.showDate !== false,
      hour12: Boolean(ck.hour12),
      position: sanitizePos(ck.position, 'top-right'),
      offsetX: clampGNum(ck.offsetX, 0, 1500, 48),
      offsetY: clampGNum(ck.offsetY, 0, 920, 40),
      scale: clampGScale(ck.scale),
    },
    weather: {
      visible: Boolean(wt.visible),
      city: String(wt.city || '').slice(0, 80),
      lat: typeof wt.lat === 'number' && Number.isFinite(wt.lat) && Math.abs(wt.lat) <= 90 ? wt.lat : null,
      lon: typeof wt.lon === 'number' && Number.isFinite(wt.lon) && Math.abs(wt.lon) <= 180 ? wt.lon : null,
      unit: wt.unit === 'F' ? 'F' : 'C',
      position: sanitizePos(wt.position, 'top-right'),
      offsetX: clampGNum(wt.offsetX, 0, 1500, 250),
      offsetY: clampGNum(wt.offsetY, 0, 920, 40),
      scale: clampGScale(wt.scale),
      refreshToken: Number.isFinite(Number(wt.refreshToken)) ? Math.max(0, Math.round(Number(wt.refreshToken))) : 0,
    },
    ticker: {
      visible: Boolean(tk.visible),
      badge: String(tk.badge || 'NOTICIAS').slice(0, 24),
      speedSec: Math.max(20, Math.min(200, Math.round(Number(tk.speedSec) || 60))),
      feeds: (Array.isArray(tk.feeds) ? tk.feeds : []).map((u) => String(u || '').trim()).filter((u) => /^https?:\\/\\//i.test(u)).slice(0, 12),
      customMessages: (Array.isArray(tk.customMessages) ? tk.customMessages : []).map((m) => String(m || '').trim().slice(0, 220)).filter(Boolean).slice(0, 12),
      position: tk.position === 'top' ? 'top' : 'bottom',
      offsetY: clampGNum(tk.offsetY, 0, 320, 0),
    },
    updatedAt: Date.now(),
  };
}

function broadcastGraphics() {
  const payload = \`data: \${JSON.stringify(graphicsState)}\\n\\n\`;
  for (const client of graphicsSseClients) {
    try { client.write(payload); } catch { graphicsSseClients.delete(client); }
  }
}

const BANNER_HTML = \`<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8" /><title>CanalFlow Banner</title>
<style>
  html,body{margin:0;padding:0;width:100%;height:100%;background:transparent!important;overflow:hidden;font-family:"Segoe UI",system-ui,sans-serif;user-select:none;pointer-events:none}
  #wrap{position:fixed;max-width:1100px;opacity:0;transform:translateY(24px);transition:opacity .45s cubic-bezier(.16,1,.3,1),transform .45s cubic-bezier(.16,1,.3,1)}
  #wrap.visible{opacity:1;transform:translateY(0)}
  #wrap.pos-bottom-left{bottom:82px;left:74px}#wrap.pos-bottom-right{bottom:82px;right:74px}#wrap.pos-top-left{top:72px;left:74px}#wrap.pos-top-right{top:72px;right:74px}
  .card{display:flex;align-items:stretch;background:rgba(11,15,23,.92);border:1px solid rgba(255,255,255,.22);border-radius:12px;box-shadow:0 14px 38px rgba(0,0,0,.62);overflow:hidden;min-width:320px}
  .bar{width:10px;flex-shrink:0;background:linear-gradient(180deg,#fbbf24,#d97706)}
  .content{padding:16px 32px 18px 26px;display:flex;flex-direction:column;justify-content:center}
  .meta{display:flex;align-items:center;gap:10px;margin-bottom:5px}
  .dot{width:10px;height:10px;border-radius:999px;background:#ef4444;flex-shrink:0}
  .label{font-size:18px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:#fbbf24}
  .title{font-size:36px;line-height:1.15;font-weight:800;color:#fff;max-width:980px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .sub{font-size:21px;line-height:1.25;font-weight:500;color:#cbd5e1;margin-top:3px;max-width:980px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  #wrap.mode-music .bar{background:linear-gradient(180deg,#34d399,#0d9488)}#wrap.mode-music .dot{background:#34d399}#wrap.mode-music .label{color:#34d399}
  #wrap.mode-next .bar{background:linear-gradient(180deg,#38bdf8,#0284c7)}#wrap.mode-next .dot{background:#38bdf8;border-radius:2px}#wrap.mode-next .label{color:#38bdf8}#wrap.mode-next .sub{color:#fcd34d;font-weight:700}
</style></head><body>
<div id="wrap" class="pos-bottom-left mode-now"><div class="card"><div class="bar"></div><div class="content"><div class="meta"><span class="dot"></span><span id="label" class="label">ESTÁS VIENDO</span></div><div id="title" class="title"></div><div id="sub" class="sub"></div></div></div></div>
<script>(function(){var w=document.getElementById('wrap'),l=document.getElementById('label'),t=document.getElementById('title'),s=document.getElementById('sub'),vm={now:1,music:1,next:1},vp={'bottom-left':1,'bottom-right':1,'top-left':1,'top-right':1},sp=new URLSearchParams(window.location.search),ht=sp.has('title')&&String(sp.get('title')||'').trim().length>0;function r(d){var m=vm[d.mode]?d.mode:'now',p=vp[d.position]?d.position:'bottom-left',tt=String(d.title||'').trim(),ss=String(d.sub||'').trim();l.textContent=String(d.label||(m==='next'?'A CONTINUACIÓN':'ESTÁS VIENDO')).trim();t.textContent=tt;s.textContent=ss;s.style.display=ss?'block':'none';w.className='pos-'+p+' mode-'+m+(d.visible&&tt?' visible':'')}if(ht){r({visible:sp.get('show')!=='0',mode:sp.get('mode')||'now',position:sp.get('pos')||'bottom-left',label:sp.get('label')||'',title:sp.get('title')||'',sub:sp.get('sub')||''})}function poll(){fetch('/api/banner',{cache:'no-store'}).then(function(x){return x.ok?x.json():null}).then(function(d){if(!d||typeof d.updatedAt!=='number')return;if(d.updatedAt===0&&ht)return;r(d)}).catch(function(){})}poll();setInterval(poll,300)})();</script>
</body></html>\`;

function decodeXml(text) {
  return String(text || '')
    .replace(/<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>/gi, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\\s+/g, ' ')
    .trim();
}

function parseRssXml(xml, fallbackSource, maxItems) {
  const chTitle = xml.match(/<channel[^>]*>[\\s\\S]*?<title(?:\\s[^>]*)?>([\\s\\S]*?)<\\/title>/i);
  const fdTitle = xml.match(/<feed[^>]*>[\\s\\S]*?<title(?:\\s[^>]*)?>([\\s\\S]*?)<\\/title>/i);
  const source = decodeXml((chTitle && chTitle[1]) || (fdTitle && fdTitle[1]) || fallbackSource).slice(0, 80);
  const pick = (blk, tag) => {
    const m = blk.match(new RegExp('<' + tag + '(?:\\\\s[^>]*)?>([\\\\s\\\\S]*?)<\\\\/' + tag + '>', 'i'));
    return m ? decodeXml(m[1]) : '';
  };
  const items = [];
  const rss = xml.match(/<item(?:\\s[^>]*)?>[\\s\\S]*?<\\/item>/gi) || [];
  if (rss.length > 0) {
    for (const raw of rss.slice(0, maxItems)) {
      const title = pick(raw, 'title').slice(0, 220);
      if (title) items.push({ title, link: pick(raw, 'link'), pubDate: pick(raw, 'pubDate'), source });
    }
    return items;
  }
  const atom = xml.match(/<entry(?:\\s[^>]*)?>[\\s\\S]*?<\\/entry>/gi) || [];
  for (const raw of atom.slice(0, maxItems)) {
    const title = pick(raw, 'title').slice(0, 220);
    const hrefM = raw.match(/<link[^>]*href=["']([^"']+)["'][^>]*\\/?>/i);
    if (title) items.push({ title, link: (hrefM && hrefM[1]) || pick(raw, 'link'), pubDate: pick(raw, 'updated') || pick(raw, 'published'), source });
  }
  return items;
}

const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  try {
    const reqUrl = new URL(req.url || '/', \`http://127.0.0.1:\${BRIDGE_PORT}\`);
    const pathname = reqUrl.pathname;

    if (pathname === '/banner') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(BANNER_HTML);
      return;
    }

    if (pathname === '/api/banner') {
      if (req.method === 'POST') {
        const chunks = [];
        for await (const chunk of req) { chunks.push(chunk); }
        try { bannerState = sanitizeBanner(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch {}
      }
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(bannerState));
      return;
    }

    if (pathname === '/api/banner/set') {
      bannerState = sanitizeBanner({
        visible: reqUrl.searchParams.get('show') !== '0',
        mode: reqUrl.searchParams.get('mode') || 'now',
        label: reqUrl.searchParams.get('label') || '',
        title: reqUrl.searchParams.get('title') || '',
        sub: reqUrl.searchParams.get('sub') || '',
        position: reqUrl.searchParams.get('pos') || 'bottom-left',
      });
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true, state: bannerState }));
      return;
    }

    if (pathname === '/api/banner-image' && req.method === 'POST') {
      const chunks = [];
      let total = 0;
      for await (const chunk of req) {
        total += chunk.length;
        if (total > 7 * 1024 * 1024) {
          res.writeHead(413, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'Imagen demasiado grande' }));
          return;
        }
        chunks.push(chunk);
      }
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        const saved = saveBannerPng(body.dataUrl);
        res.writeHead(saved.ok ? 200 : 400, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(saved));
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'JSON inválido' }));
      }
      return;
    }

    if (pathname === '/graphics') {
      const localHtml = path.join(process.cwd(), 'graphics.html');
      if (fs.existsSync(localHtml)) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        fs.createReadStream(localHtml).pipe(res);
      } else {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Coloca graphics.html en la misma carpeta o usa la URL web con ?bridge=http://127.0.0.1:8090');
      }
      return;
    }

    if (pathname === '/api/graphics/stream') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.write(\`data: \${JSON.stringify(graphicsState)}\\n\\n\`);
      graphicsSseClients.add(res);
      const ka = setInterval(() => {
        try { res.write(': keepalive\\n\\n'); } catch { clearInterval(ka); graphicsSseClients.delete(res); }
      }, 25000);
      req.on('close', () => { clearInterval(ka); graphicsSseClients.delete(res); });
      return;
    }

    if (pathname === '/api/graphics') {
      if (req.method === 'POST') {
        const chunks = [];
        let total = 0;
        for await (const chunk of req) {
          total += chunk.length;
          if (total > 64 * 1024) break;
          chunks.push(chunk);
        }
        try {
          graphicsState = sanitizeGraphics(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
          broadcastGraphics();
        } catch {}
      }
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(graphicsState));
      return;
    }

    // Local RSS proxy (zero CORS issues for Catholic news feeds)
    if (pathname === '/api/rss') {
      const target = (reqUrl.searchParams.get('url') || '').trim();
      const limit = Math.max(1, Math.min(30, Number(reqUrl.searchParams.get('limit')) || 12));
      if (!target) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Falta url', items: [] }));
        return;
      }
      const upstream = await fetch(target, {
        headers: {
          'User-Agent': 'CanalFlowTV-RSS/1.0',
          Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*',
        },
        redirect: 'follow',
      });
      if (!upstream.ok) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'HTTP ' + upstream.status, items: [] }));
        return;
      }
      const xml = await upstream.text();
      const items = parseRssXml(xml, target, limit);
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=180' });
      res.end(JSON.stringify({ ok: true, source: (items[0] && items[0].source) || target, items }));
      return;
    }

    if (pathname !== '/vmix') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        service: 'CanalFlow vMix Bridge',
      }));
      return;
    }

    const host = reqUrl.searchParams.get('_targetHost') || '127.0.0.1';
    const port = reqUrl.searchParams.get('_targetPort') || '8088';
    reqUrl.searchParams.delete('_targetHost');
    reqUrl.searchParams.delete('_targetPort');

    const vmixUrl = \`http://\${host}:\${port}/api/?\${reqUrl.searchParams.toString()}\`;
    const upstream = await fetch(vmixUrl);
    const body = await upstream.text();

    res.writeHead(upstream.status, {
      'Content-Type': upstream.headers.get('content-type') || 'text/xml; charset=utf-8',
    });
    res.end(body);
  } catch (err) {
    res.writeHead(502, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
  }
});

server.listen(BRIDGE_PORT, '127.0.0.1', () => {
  console.log(\`[CanalFlow Bridge] API vMix: http://127.0.0.1:\${BRIDGE_PORT}/vmix\`);
});
`;
}

export function exportScheduleToM3U(day: ScheduleDay): string {
  const lines = ['#EXTM3U', `#PLAYLIST:CanalFlow ${day.dateKey}`];
  for (const block of day.blocks) {
    lines.push(`#EXTINF:${block.durationSec},${block.startTime} - ${block.title}`);
    lines.push(block.filePath);
  }
  return lines.join('\n');
}

export function exportScheduleToVmixCsv(day: ScheduleDay): string {
  const header = 'HoraInicio,TipoHorario,Titulo,Subtitulo,Categoria,DuracionSeg,RutaArchivo,InputVmix,CortesPublicitarios';
  const rows = day.blocks.map((b) => {
    const esc = (val: string) => `"${String(val || '').replace(/"/g, '""')}"`;
    return [
      esc(b.startTime),
      esc(b.isFixedTime ? 'FIJO' : 'SECUENCIAL'),
      esc(b.title),
      esc(b.subtitle),
      esc(b.category),
      b.durationSec,
      esc(b.filePath),
      esc(b.vmixInputName),
      b.adBreaks.length,
    ].join(',');
  });
  return [header, ...rows].join('\n');
}
