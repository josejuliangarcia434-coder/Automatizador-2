import { ScheduleDay, VmixConfig, VmixTransitionType } from '../types/broadcast';
import { buildStandaloneOverlayHtml } from './standaloneOverlayHtml';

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
        .filter((f) => Boolean(f.name));

      return {
        key: el.getAttribute('key') || '',
        number: Number(el.getAttribute('number') || 0),
        type: el.getAttribute('type') || 'Video',
        title: el.getAttribute('title') || el.textContent || 'Sin título',
        state: el.getAttribute('state') || 'Paused',
        positionMs: Number(el.getAttribute('position') || 0),
        durationMs: Number(el.getAttribute('duration') || 0),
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

  if (matched.state !== 'Running') {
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
  value: string
): Promise<{ ok: boolean; detail: string }> {
  const field = selectedName.trim();
  if (!field) {
    return { ok: true, detail: 'Sin campo GT Title configurado' };
  }
  return sendVmixCommand(config, 'SetText', {
    Input: String(inputRef),
    SelectedName: field,
    Value: value,
  });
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
  const overlaysJson = JSON.stringify({
    ticker: buildStandaloneOverlayHtml('ticker'),
    now: buildStandaloneOverlayHtml('now'),
    next: buildStandaloneOverlayHtml('next'),
    all: buildStandaloneOverlayHtml('all'),
  });

  return `// Puente Local vMix + Overlays HTML5 + XAML/PNG + Data Sources para CanalFlow (Node.js 18+)
// Ejecutar en la PC con vMix: node vmix-bridge.mjs
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OVERLAY_ASSETS_DIR = path.join(__dirname, 'canalflow-overlays');
const BRIDGE_PORT = 8090;
const OVERLAY_HTML = ${overlaysJson};

try {
  fs.mkdirSync(OVERLAY_ASSETS_DIR, { recursive: true });
} catch {}

let liveGraphicsState = {
  config: null,
  snapshot: null,
  updatedAtMs: 0,
};

function safeFilename(name, fallback, allowedExt) {
  const base = String(name || fallback).replace(/[^a-zA-Z0-9._-]/g, '_');
  return base.toLowerCase().endsWith(allowedExt) ? base : fallback;
}

function escapeXmlStr(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildTickerRows() {
  const cfg = liveGraphicsState.config || {};
  const live = liveGraphicsState.snapshot || {};
  const badge = String(cfg.tickerLabel || 'NOTICIAS CATÓLICAS');
  const nowTitle = String(live.nowTitle || live.stationName || 'En emisión');
  const nextTitle = String(live.nextTitle || '');
  const nextTime = live.nextStartTime ? String(live.nextStartTime).slice(0, 5) : '';
  const manual = Array.isArray(cfg.tickerManualMessages)
    ? cfg.tickerManualMessages.map((s) => String(s || '').trim()).filter(Boolean)
    : [];
  const heads = Array.isArray(live.headlines)
    ? live.headlines.filter((h) => h && String(h.title || '').trim())
    : [];
  const rows = [];
  manual.forEach((m) => rows.push({ badge, source: 'Canal', text: m, nowTitle, nextTitle, nextTime }));
  heads.forEach((h) => rows.push({ badge, source: String(h.source || 'Noticias'), text: String(h.title).trim(), nowTitle, nextTitle, nextTime }));
  if (rows.length === 0) {
    rows.push({ badge, source: 'CanalFlow', text: 'Señal en vivo · Noticias católicas', nowTitle, nextTitle, nextTime });
  }
  return rows;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 2 * 1024 * 1024) {
        reject(new Error('Payload demasiado grande'));
        req.destroy();
      }
    });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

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

    // Standalone transparent HTML5 overlays for vMix Web Browser Input
    if (pathname === '/overlay' || pathname.startsWith('/overlay/')) {
      const mode = pathname.replace('/overlay/', '').replace('/overlay', '') || 'all';
      const html = OVERLAY_HTML[mode] || OVERLAY_HTML.all;
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(html);
      return;
    }

    // Live graphics state sync (POST from CanalFlow app, GET from vMix Browser Input)
    if (pathname === '/api/graphics/state') {
      if (req.method === 'POST') {
        const raw = await readBody(req);
        const body = raw ? JSON.parse(raw) : {};
        if (body && typeof body === 'object') {
          if (body.config && typeof body.config === 'object') liveGraphicsState.config = body.config;
          if (body.snapshot && typeof body.snapshot === 'object') liveGraphicsState.snapshot = body.snapshot;
          liveGraphicsState.updatedAtMs = Date.now();
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, updatedAtMs: liveGraphicsState.updatedAtMs }));
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      });
      res.end(JSON.stringify({ ok: true, ...liveGraphicsState }));
      return;
    }

    // Save native vMix XAML title to disk on the vMix PC (100% transparent, zero browser input)
    if (pathname.startsWith('/api/graphics/save-xaml/') && req.method === 'POST') {
      const mode = pathname.replace('/api/graphics/save-xaml/', '').trim().toLowerCase();
      const raw = await readBody(req);
      const body = raw ? JSON.parse(raw) : {};
      const content = String(body.content || '');
      if (!content) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Contenido XAML vacío' }));
        return;
      }
      fs.mkdirSync(OVERLAY_ASSETS_DIR, { recursive: true });
      const fileName = safeFilename(body.filename, \`CanalFlow_\${mode || 'title'}.xaml\`, '.xaml');
      const filePath = path.join(OVERLAY_ASSETS_DIR, fileName);
      fs.writeFileSync(filePath, content, 'utf8');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, filePath }));
      return;
    }

    // Save 1920x1080 RGBA transparent PNG overlay to disk on the vMix PC
    if (pathname.startsWith('/api/graphics/save-png/') && req.method === 'POST') {
      const mode = pathname.replace('/api/graphics/save-png/', '').trim().toLowerCase();
      const raw = await readBody(req);
      const body = raw ? JSON.parse(raw) : {};
      const dataUrl = String(body.dataUrl || '');
      const b64 = dataUrl.replace(/^data:image\\/png;base64,/i, '');
      if (!b64) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Imagen PNG vacía' }));
        return;
      }
      fs.mkdirSync(OVERLAY_ASSETS_DIR, { recursive: true });
      const fileName = safeFilename(body.filename, \`CanalFlow_\${mode || 'overlay'}.png\`, '.png');
      const filePath = path.join(OVERLAY_ASSETS_DIR, fileName);
      fs.writeFileSync(filePath, Buffer.from(b64, 'base64'));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, filePath }));
      return;
    }

    // vMix Data Sources Manager feeds (JSON & XML)
    if (pathname === '/api/rss/ticker.json') {
      const rows = buildTickerRows();
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(rows));
      return;
    }
    if (pathname === '/api/rss/ticker.xml') {
      const rows = buildTickerRows();
      const xml = '<?xml version="1.0" encoding="utf-8"?><rss version="2.0"><channel><title>CanalFlow Ticker</title>' +
        rows.map((r) => '<item><title>' + escapeXmlStr(r.text) + '</title><source>' + escapeXmlStr(r.source) + '</source><badge>' + escapeXmlStr(r.badge) + '</badge><nowTitle>' + escapeXmlStr(r.nowTitle) + '</nowTitle><nextTitle>' + escapeXmlStr(r.nextTitle) + '</nextTitle><nextTime>' + escapeXmlStr(r.nextTime) + '</nextTime></item>').join('') +
        '</channel></rss>';
      res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(xml);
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
        service: 'CanalFlow vMix Bridge + Overlays + XAML/PNG + Data Sources',
        assetsDir: OVERLAY_ASSETS_DIR,
        overlays: ['ticker', 'now', 'next', 'all'],
        dataSources: ['/api/rss/ticker.json', '/api/rss/ticker.xml'],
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
  console.log(\`[CanalFlow Bridge] API vMix:    http://127.0.0.1:\${BRIDGE_PORT}/vmix\`);
  console.log(\`[CanalFlow Bridge] Overlays TV: http://127.0.0.1:\${BRIDGE_PORT}/overlay/ticker\`);
  console.log(\`                                http://127.0.0.1:\${BRIDGE_PORT}/overlay/now\`);
  console.log(\`                                http://127.0.0.1:\${BRIDGE_PORT}/overlay/next\`);
  console.log(\`                                http://127.0.0.1:\${BRIDGE_PORT}/overlay/all\`);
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
