import { app, BrowserWindow, shell } from 'electron'
import { existsSync } from 'fs'
import { join } from 'path'
import { registerFileHandlers } from './fileHandlers'
import { JavaSidecarManager, registerSidecarHandlers, type BackendStatus } from './javaSidecar'

let mainWindow: BrowserWindow | null = null
let javaSidecar: JavaSidecarManager | null = null

function resolveBackendRuntime(): { enabled: boolean; javaExecutable: string; jarPath: string } {
  const javaBinName = process.platform === 'win32' ? 'java.exe' : 'java'

  if (app.isPackaged) {
    // 打包版：自动启用内置精简 JRE + Spring Boot ONNX 后端 JAR，双击即用
    const backendDir = join(process.resourcesPath, 'backend')
    const bundledJava = join(backendDir, 'jre', 'bin', javaBinName)
    const bundledJar = join(backendDir, 'lidar-detector-backend.jar')
    return {
      enabled: process.env.DISABLE_JAVA_BACKEND !== 'true',
      javaExecutable: existsSync(bundledJava) ? bundledJava : 'java',
      jarPath: bundledJar
    }
  }

  // 开发模式：默认关闭（方便独立运行 IDEA/Maven 后端）；设 ENABLE_JAVA_BACKEND=true 可测试 Sidecar
  const devBackendDir = join(process.cwd(), 'build-resources', 'backend')
  const devBundledJava = join(devBackendDir, 'jre', 'bin', javaBinName)
  const devJar = process.env.JAVA_BACKEND_JAR ?? join(devBackendDir, 'lidar-detector-backend.jar')
  return {
    enabled: process.env.ENABLE_JAVA_BACKEND === 'true',
    javaExecutable: existsSync(devBundledJava) ? devBundledJava : 'java',
    jarPath: devJar
  }
}

function broadcastBackendStatus(status: BackendStatus): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('backend:status-changed', status)
  }
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1120,
    minHeight: 700,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#0d1117',
    title: 'PillarSense Studio',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow?.show()
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  if (process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

app.whenReady().then(() => {
  const runtime = resolveBackendRuntime()
  javaSidecar = new JavaSidecarManager(
    {
      enabled: runtime.enabled,
      javaExecutable: runtime.javaExecutable,
      jarPath: runtime.jarPath,
      healthPath: '/api/health',
      healthTimeoutMs: 30_000
    },
    (status) => broadcastBackendStatus(status)
  )

  registerFileHandlers()
  registerSidecarHandlers(javaSidecar)

  // 先秒开主窗口，后台异步拉起内置 Java 后端并推送连接状态，启动体验零卡顿
  createWindow()
  void javaSidecar.start()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    }
  })
})

app.on('before-quit', () => {
  javaSidecar?.stop()
})

app.on('window-all-closed', () => {
  javaSidecar?.stop()
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

process.on('SIGINT', () => {
  javaSidecar?.stop()
  app.quit()
})

process.on('SIGTERM', () => {
  javaSidecar?.stop()
  app.quit()
})
