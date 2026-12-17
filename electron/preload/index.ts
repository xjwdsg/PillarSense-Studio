import { contextBridge, ipcRenderer } from 'electron'

export interface ElectronAPI {
  openPointCloudFile: () => Promise<{
    canceled: boolean
    filePath?: string
    fileName?: string
    buffer?: Uint8Array
    byteLength?: number
    files?: { fileName: string; filePath: string }[]
  }>
  openPointCloudFolder: () => Promise<{
    canceled: boolean
    dirPath?: string
    folderName?: string
    files?: { fileName: string; filePath: string }[]
  }>
  readPointCloudFile: (filePath: string) => Promise<{
    canceled: boolean
    filePath?: string
    fileName?: string
    buffer?: Uint8Array
    byteLength?: number
  }>
  loadDemoPointCloud: () => Promise<{
    canceled: boolean
    filePath?: string
    fileName?: string
    buffer?: Uint8Array
    byteLength?: number
  }>
  saveAnnotationsFile: (payload: {
    defaultFileName: string
    content: string
    format: 'json' | 'kitti'
  }) => Promise<{
    canceled: boolean
    filePath?: string
    fileName?: string
  }>
  openAnnotationsFile: () => Promise<{
    canceled: boolean
    filePath?: string
    fileName?: string
    content?: string
  }>
  getBackendStatus: () => Promise<{
    mode: 'mock' | 'java'
    connected: boolean
    port: number | null
    baseUrl: string | null
    message: string
  }>
  restartBackend: () => Promise<{
    mode: 'mock' | 'java'
    connected: boolean
    port: number | null
    baseUrl: string | null
    message: string
  }>
  onBackendStatusChanged: (
    callback: (status: {
      mode: 'mock' | 'java'
      connected: boolean
      port: number | null
      baseUrl: string | null
      message: string
    }) => void
  ) => () => void
}

const electronAPI: ElectronAPI = {
  openPointCloudFile: () => ipcRenderer.invoke('dialog:open-pointcloud'),
  openPointCloudFolder: () => ipcRenderer.invoke('dialog:open-pointcloud-folder'),
  readPointCloudFile: (filePath) => ipcRenderer.invoke('file:read-pointcloud', filePath),
  loadDemoPointCloud: () => ipcRenderer.invoke('demo:load-pointcloud'),
  saveAnnotationsFile: (payload) => ipcRenderer.invoke('dialog:save-annotations', payload),
  openAnnotationsFile: () => ipcRenderer.invoke('dialog:open-annotations'),
  getBackendStatus: () => ipcRenderer.invoke('backend:get-status'),
  restartBackend: () => ipcRenderer.invoke('backend:restart'),
  onBackendStatusChanged: (callback) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      status: {
        mode: 'mock' | 'java'
        connected: boolean
        port: number | null
        baseUrl: string | null
        message: string
      }
    ) => callback(status)
    ipcRenderer.on('backend:status-changed', listener)
    return () => ipcRenderer.removeListener('backend:status-changed', listener)
  }
}

contextBridge.exposeInMainWorld('electronAPI', electronAPI)
