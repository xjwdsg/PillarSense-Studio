import { dialog, ipcMain, BrowserWindow } from 'electron'
import { access, readdir, readFile, writeFile } from 'fs/promises'
import { basename, join } from 'path'

export interface OpenPointCloudResult {
  canceled: boolean
  filePath?: string
  fileName?: string
  buffer?: Uint8Array
  byteLength?: number
  /** 多选多个点云文件时返回按文件名自然排序的帧列表 */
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

async function collectPointCloudFiles(
  dirPath: string,
  maxDepth = 3,
  depth = 0
): Promise<FolderFrameEntry[]> {
  if (depth > maxDepth) return []
  const entries = await readdir(dirPath, { withFileTypes: true })
  const collected: FolderFrameEntry[] = []

  for (const entry of entries) {
    const fullPath = join(dirPath, entry.name)
    if (entry.isFile() && /\.(pcd|bin|npy)$/i.test(entry.name)) {
      collected.push({ fileName: entry.name, filePath: fullPath })
    } else if (
      entry.isDirectory() &&
      depth < maxDepth &&
      entry.name !== 'node_modules' &&
      !entry.name.startsWith('.')
    ) {
      const nested = await collectPointCloudFiles(fullPath, maxDepth, depth + 1)
      collected.push(...nested)
    }
  }
  return collected
}

/**
 * Registers IPC handlers for reading local LiDAR point cloud files (.pcd / .bin / .npy).
 * Raw binary bytes are returned as Uint8Array via Electron structured clone (never JSON).
 */
export function registerFileHandlers(): void {
  ipcMain.handle('dialog:open-pointcloud', async (event): Promise<OpenPointCloudResult> => {
    const win = BrowserWindow.fromWebContents(event.sender) ?? undefined
    const dialogOptions: Electron.OpenDialogOptions = {
      title: '打开激光雷达点云文件（支持多选多帧）',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Point Cloud Files (*.pcd, *.bin, *.npy)', extensions: ['pcd', 'bin', 'npy'] },
        { name: 'PCD Point Cloud (*.pcd)', extensions: ['pcd'] },
        { name: 'KITTI Binary (*.bin)', extensions: ['bin'] },
        { name: 'NumPy Point Cloud (*.npy)', extensions: ['npy'] }
      ]
    }
    const result = win
      ? await dialog.showOpenDialog(win, dialogOptions)
      : await dialog.showOpenDialog(dialogOptions)

    if (result.canceled || result.filePaths.length === 0) {
      return { canceled: true }
    }

    // 多选多个文件时直接返回帧序列列表，前端自动开启底部帧时间轴
    if (result.filePaths.length > 1) {
      const files: FolderFrameEntry[] = result.filePaths
        .map((fp) => ({ fileName: basename(fp), filePath: fp }))
        .sort((a, b) =>
          a.fileName.localeCompare(b.fileName, undefined, { numeric: true, sensitivity: 'base' })
        )
      return { canceled: false, files }
    }

    const filePath = result.filePaths[0]
    const nodeBuffer = await readFile(filePath)
    // Slice into a clean Uint8Array backed by its own ArrayBuffer for fast zero-JSON IPC transfer
    const binaryData = new Uint8Array(
      nodeBuffer.buffer.slice(nodeBuffer.byteOffset, nodeBuffer.byteOffset + nodeBuffer.byteLength)
    )

    return {
      canceled: false,
      filePath,
      fileName: basename(filePath),
      buffer: binaryData,
      byteLength: binaryData.byteLength
    }
  })

  ipcMain.handle(
    'dialog:open-pointcloud-folder',
    async (event): Promise<OpenPointCloudFolderResult> => {
      const win = BrowserWindow.fromWebContents(event.sender) ?? undefined
      const dialogOptions: Electron.OpenDialogOptions = {
        title: '选择包含多帧点云 (.pcd / .bin / .npy) 的文件夹',
        properties: ['openDirectory']
      }
      const result = win
        ? await dialog.showOpenDialog(win, dialogOptions)
        : await dialog.showOpenDialog(dialogOptions)

      if (result.canceled || result.filePaths.length === 0) {
        return { canceled: true }
      }

      const dirPath = result.filePaths[0]
      const files = (await collectPointCloudFiles(dirPath)).sort((a, b) =>
        a.fileName.localeCompare(b.fileName, undefined, { numeric: true, sensitivity: 'base' })
      )

      return {
        canceled: false,
        dirPath,
        folderName: basename(dirPath),
        files
      }
    }
  )

  ipcMain.handle(
    'file:read-pointcloud',
    async (_event, filePath: string): Promise<OpenPointCloudResult> => {
      if (!filePath || !/\.(pcd|bin|npy)$/i.test(filePath)) {
        throw new Error('不支持的点云文件路径')
      }
      const nodeBuffer = await readFile(filePath)
      const binaryData = new Uint8Array(
        nodeBuffer.buffer.slice(nodeBuffer.byteOffset, nodeBuffer.byteOffset + nodeBuffer.byteLength)
      )
      return {
        canceled: false,
        filePath,
        fileName: basename(filePath),
        buffer: binaryData,
        byteLength: binaryData.byteLength
      }
    }
  )

  ipcMain.handle('demo:load-pointcloud', async (): Promise<OpenPointCloudResult> => {
    const candidates = [
      join(__dirname, '../renderer/demo/SUSTech_000950.pcd'),
      join(process.cwd(), 'public/demo/SUSTech_000950.pcd')
    ]
    let resolvedPath: string | null = null
    for (const candidate of candidates) {
      try {
        await access(candidate)
        resolvedPath = candidate
        break
      } catch {
        // try next
      }
    }
    if (!resolvedPath) {
      return { canceled: true }
    }
    const nodeBuffer = await readFile(resolvedPath)
    const binaryData = new Uint8Array(
      nodeBuffer.buffer.slice(nodeBuffer.byteOffset, nodeBuffer.byteOffset + nodeBuffer.byteLength)
    )
    return {
      canceled: false,
      filePath: resolvedPath,
      fileName: basename(resolvedPath),
      buffer: binaryData,
      byteLength: binaryData.byteLength
    }
  })

  ipcMain.handle(
    'dialog:save-annotations',
    async (event, payload: SaveAnnotationPayload): Promise<SaveAnnotationResult> => {
      const win = BrowserWindow.fromWebContents(event.sender) ?? undefined
      const isJson = payload.format === 'json'
      const dialogOptions: Electron.SaveDialogOptions = {
        title: isJson ? '导出标注文件 (JSON)' : '导出标注文件 (KITTI .txt)',
        defaultPath: payload.defaultFileName,
        filters: isJson
          ? [{ name: 'JSON Annotations (*.json)', extensions: ['json'] }]
          : [{ name: 'KITTI Labels (*.txt)', extensions: ['txt'] }]
      }
      const result = win
        ? await dialog.showSaveDialog(win, dialogOptions)
        : await dialog.showSaveDialog(dialogOptions)

      if (result.canceled || !result.filePath) {
        return { canceled: true }
      }

      await writeFile(result.filePath, payload.content, 'utf-8')
      return {
        canceled: false,
        filePath: result.filePath,
        fileName: basename(result.filePath)
      }
    }
  )

  ipcMain.handle('dialog:open-annotations', async (event): Promise<OpenAnnotationResult> => {
    const win = BrowserWindow.fromWebContents(event.sender) ?? undefined
    const dialogOptions: Electron.OpenDialogOptions = {
      title: '导入 3D 标注文件 (JSON / KITTI .txt)',
      properties: ['openFile'],
      filters: [
        { name: 'Annotation Files (*.json, *.txt)', extensions: ['json', 'txt'] },
        { name: 'JSON Annotations (*.json)', extensions: ['json'] },
        { name: 'KITTI Labels (*.txt)', extensions: ['txt'] }
      ]
    }
    const result = win
      ? await dialog.showOpenDialog(win, dialogOptions)
      : await dialog.showOpenDialog(dialogOptions)

    if (result.canceled || result.filePaths.length === 0) {
      return { canceled: true }
    }

    const filePath = result.filePaths[0]
    const content = await readFile(filePath, 'utf-8')
    return {
      canceled: false,
      filePath,
      fileName: basename(filePath),
      content
    }
  })
}
