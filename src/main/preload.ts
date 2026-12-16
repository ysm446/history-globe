import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('weatherApi', {
  listCloudSets: () => ipcRenderer.invoke('cloud-sets:list'),
  loadCloudSet: (id: string) => ipcRenderer.invoke('cloud-sets:load', id),
  captureCloudSet: (at?: string) => ipcRenderer.invoke('cloud-sets:capture', at),
  renameCloudSet: (id: string, name: string) => ipcRenderer.invoke('cloud-sets:rename', id, name),
  deleteCloudSet: (id: string) => ipcRenderer.invoke('cloud-sets:delete', id),
  selectCloudSet: (id: string | null) => ipcRenderer.invoke('cloud-sets:select', id),
  setMode: (mode: string) => ipcRenderer.invoke('mode:set', mode),
  setGraphics: (graphics: unknown) => ipcRenderer.invoke('graphics:set', graphics),
  getGraphicsDefaults: () => ipcRenderer.invoke('graphics:defaults'),
  setPanels: (panels: unknown) => ipcRenderer.invoke('panels:set', panels),
  setCameraBookmark: (slot: number, bookmark: unknown) => ipcRenderer.invoke('camera-bookmark:set', slot, bookmark),
  listTours: () => ipcRenderer.invoke('tours:list'),
  saveTour: (tour: unknown) => ipcRenderer.invoke('tours:save', tour),
  deleteTour: (id: string) => ipcRenderer.invoke('tours:delete', id),
  loadHistory: () => ipcRenderer.invoke('history:load'),
  getTexture: (name: string) => ipcRenderer.invoke('texture:get', name),
  getEarthTile: (layer: string, col: number, row: number) => ipcRenderer.invoke('earth-tile:get', layer, col, row),
  getTerrainSlope: (col: number, row: number) => ipcRenderer.invoke('terrain-slope:get', col, row),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (settings: unknown) => ipcRenderer.invoke('settings:set', settings),
  listAudioTracks: () => ipcRenderer.invoke('audio:list'),
  selectAudioTrack: (file: string) => ipcRenderer.invoke('audio:select', file),
  clearAudioFile: () => ipcRenderer.invoke('audio:clear'),
  setAudioVolume: (volume: number) => ipcRenderer.invoke('audio:volume', volume),
  searchLocations: (query: string) => ipcRenderer.invoke('locations:search', query),
  revealScreenshot: (filePath: string) => ipcRenderer.invoke('screenshot:reveal', filePath),
  onScreenshot: (callback: (filePath: string | null) => void) => {
    ipcRenderer.on('screenshot:done', (_event, filePath: string | null) => callback(filePath));
  },
  onRecordingToggle: (callback: () => void) => {
    ipcRenderer.on('recording:toggle', () => callback());
  },
  recordingBegin: (extension: string) => ipcRenderer.invoke('recording:begin', extension),
  recordingChunk: (chunk: Uint8Array) => ipcRenderer.invoke('recording:chunk', chunk),
  recordingEnd: () => ipcRenderer.invoke('recording:end'),
  watchVram: (enabled: boolean) => ipcRenderer.invoke('vram:watch', enabled),
  onMcpCall: (callback: (id: string, tool: string, args: Record<string, unknown>) => void) => {
    ipcRenderer.on('mcp:call', (_event, id: string, tool: string, args: Record<string, unknown>) => callback(id, tool, args));
  },
  mcpReply: (id: string, ok: boolean, value: unknown) => ipcRenderer.send('mcp:reply', id, ok, value),
  onVram: (callback: (bytes: number | null) => void) => {
    ipcRenderer.on('vram:usage', (_event, bytes: number | null) => callback(bytes));
  },
});
