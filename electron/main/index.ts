import { app, BrowserWindow, shell } from 'electron'
import { join } from 'path'
import { registerFileHandlers } from './fileHandlers'
import { JavaSidecarManager, registerSidecarHandlers } from './javaSidecar'

let mainWindow: BrowserWindow | null = null

// 默认关闭 Java Sidecar（Mock 模式）；需要接入本地 Spring Boot / Java 后端时将 enabled 改为 true
const javaSidecar = new JavaSidecarManager({
  enabled: process.env.ENABLE_JAVA_BACKEND === 'true',
  jarPath: process.env.JAVA_BACKEND_JAR ?? './backend/lidar-agent-backend.jar'
})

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

app.whenReady().then(async () => {
  registerFileHandlers()
  registerSidecarHandlers(javaSidecar)

  await javaSidecar.start()
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    }
  })
})

app.on('before-quit', () => {
  javaSidecar.stop()
})

app.on('window-all-closed', () => {
  javaSidecar.stop()
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

process.on('SIGINT', () => {
  javaSidecar.stop()
  app.quit()
})

process.on('SIGTERM', () => {
  javaSidecar.stop()
  app.quit()
})
