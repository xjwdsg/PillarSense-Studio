/// <reference types="vite/client" />

import type { BackendStatus } from './lidar'

export interface OpenPointCloudResult {
  canceled: boolean
  filePath?: string
  fileName?: string
  buffer?: Uint8Array
  byteLength?: number
  files?: FolderFrameEntry[]
}

export interface FolderFrameEntry {
  fileName: string
  filePath: string
}

export interface OpenPointCloudFolderResult {
  canceled: boolean
  dirPath?: string
  folderName?: string
  files?: FolderFrameEntry[]
}

export interface SaveAnnotationPayload {
  defaultFileName: string
  content: string
  format: 'json' | 'kitti'
}

export interface SaveAnnotationResult {
  canceled: boolean
  filePath?: string
  fileName?: string
}

export interface OpenAnnotationResult {
  canceled: boolean
  filePath?: string
  fileName?: string
  content?: string
}

export interface ElectronAPI {
  openPointCloudFile: () => Promise<OpenPointCloudResult>
  openPointCloudFolder: () => Promise<OpenPointCloudFolderResult>
  readPointCloudFile: (filePath: string) => Promise<OpenPointCloudResult>
  loadDemoPointCloud: () => Promise<OpenPointCloudResult>
  saveAnnotationsFile: (payload: SaveAnnotationPayload) => Promise<SaveAnnotationResult>
  openAnnotationsFile: () => Promise<OpenAnnotationResult>
  getBackendStatus: () => Promise<BackendStatus>
  restartBackend: () => Promise<BackendStatus>
  onBackendStatusChanged: (callback: (status: BackendStatus) => void) => () => void
}

declare global {
  interface Window {
    electronAPI?: ElectronAPI
  }
}

export {}
