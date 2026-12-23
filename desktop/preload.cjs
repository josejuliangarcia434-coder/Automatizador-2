const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('canalflowDesktop', {
  isDesktop: true,
  pickVideoFiles: () => ipcRenderer.invoke('canalflow:pick-video-files'),
  pickVideoFolder: () => ipcRenderer.invoke('canalflow:pick-video-folder'),
  pickFolderPath: () => ipcRenderer.invoke('canalflow:pick-folder-path'),
  inspectDailyTargets: (targets) => ipcRenderer.invoke('canalflow:inspect-daily-targets', targets),
  checkMediaExists: (paths) => ipcRenderer.invoke('canalflow:check-media-exists', paths),
  getAutoLaunch: () => ipcRenderer.invoke('canalflow:get-auto-launch'),
  setAutoLaunch: (enabled) => ipcRenderer.invoke('canalflow:set-auto-launch', Boolean(enabled)),
  setOnAirPowerGuard: (active) => ipcRenderer.send('canalflow:set-power-guard', Boolean(active)),
  syncShutdownState: (payload) => ipcRenderer.send('canalflow:sync-shutdown-state', payload),
  appendAsRunLog: (entry) => ipcRenderer.send('canalflow:append-asrun-log', entry),
  loadAsRunLogs: (limit) => ipcRenderer.invoke('canalflow:load-asrun-logs', limit),
  saveBannerPng: (dataUrl) => ipcRenderer.invoke('canalflow:save-banner-png', String(dataUrl || '')),
  getBridgeStatus: () => ipcRenderer.invoke('canalflow:get-bridge-status'),
});
