import { ipcMain } from 'electron'
import { spawn, execSync, type ChildProcess } from 'child_process'
import { createServer } from 'net'
import http from 'http'
import { existsSync } from 'fs'

export interface JavaSidecarConfig {
  /** 默认关闭，处于 Mock 模式；接入真实 Java 后端时置为 true */
  enabled: boolean
  /** Java 可执行文件路径（默认使用 PATH 中的 java） */
  javaExecutable: string
  /** Spring Boot / Netty 后端 jar 路径 */
  jarPath: string
  /** 健康检查 HTTP 路径 */
  healthPath: string
  /** 启动健康检查超时时间（毫秒） */
  healthTimeoutMs: number
  /** 额外 JVM 参数 */
  jvmArgs?: string[]
}

export interface BackendStatus {
  mode: 'mock' | 'java'
  connected: boolean
  port: number | null
  baseUrl: string | null
  message: string
}

const DEFAULT_CONFIG: JavaSidecarConfig = {
  enabled: false,
  javaExecutable: 'java',
  jarPath: './backend/lidar-agent-backend.jar',
  healthPath: '/api/health',
  healthTimeoutMs: 20_000,
  jvmArgs: ['-Xms256m', '-Xmx1024m']
}

/**
 * 本地 Java 后端 Sidecar 进程管理器。
 * 封装动态寻找空闲端口、启动 java -jar、HTTP 健康检查以及应用退出时强制清理子进程。
 */
export class JavaSidecarManager {
  private readonly config: JavaSidecarConfig
  private child: ChildProcess | null = null
  private port: number | null = null
  private status: BackendStatus
  private onStatusChange?: (status: BackendStatus) => void

  constructor(config?: Partial<JavaSidecarConfig>, onStatusChange?: (status: BackendStatus) => void) {
    this.config = { ...DEFAULT_CONFIG, ...config }
    this.onStatusChange = onStatusChange
    this.status = {
      mode: this.config.enabled ? 'java' : 'mock',
      connected: false,
      port: null,
      baseUrl: null,
      message: this.config.enabled ? '正在启动内置 Java 后端...' : 'Mock 模式（本地模拟 Agent）'
    }
  }

  private setStatus(next: BackendStatus): void {
    this.status = next
    this.onStatusChange?.({ ...this.status })
  }

  public getStatus(): BackendStatus {
    return { ...this.status }
  }

  /** 动态查找本机空闲 TCP 端口 */
  public findFreePort(): Promise<number> {
    return new Promise((resolve, reject) => {
      const server = createServer()
      server.unref()
      server.on('error', reject)
      server.listen(0, '127.0.0.1', () => {
        const address = server.address()
        if (!address || typeof address === 'string') {
          server.close(() => reject(new Error('Failed to resolve ephemeral port')))
          return
        }
        const freePort = address.port
        server.close((err) => {
          if (err) reject(err)
          else resolve(freePort)
        })
      })
    })
  }

  /** 启动 Java Sidecar 并等待健康检查通过 */
  public async start(): Promise<BackendStatus> {
    if (!this.config.enabled) {
      this.setStatus({
        mode: 'mock',
        connected: false,
        port: null,
        baseUrl: null,
        message: 'Mock 模式（未启用 Java Sidecar）'
      })
      return this.getStatus()
    }

    if (!existsSync(this.config.jarPath)) {
      this.setStatus({
        mode: 'mock',
        connected: false,
        port: null,
        baseUrl: null,
        message: `未找到后端 JAR (${this.config.jarPath})，已回退 Mock 模式`
      })
      return this.getStatus()
    }

    this.stop()
    this.setStatus({
      mode: 'java',
      connected: false,
      port: null,
      baseUrl: null,
      message: '正在启动内置 Java 后端...'
    })

    try {
      const freePort = await this.findFreePort()
      this.port = freePort
      const args = [
        ...(this.config.jvmArgs ?? []),
        '-jar',
        this.config.jarPath,
        `--server.port=${freePort}`,
        '--server.address=127.0.0.1'
      ]

      this.child = spawn(this.config.javaExecutable, args, {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true
      })

      this.child.stdout?.on('data', (chunk: Buffer) => {
        console.log(`[JavaSidecar] ${chunk.toString().trim()}`)
      })
      this.child.stderr?.on('data', (chunk: Buffer) => {
        console.error(`[JavaSidecar:ERR] ${chunk.toString().trim()}`)
      })
      this.child.on('exit', (code, signal) => {
        console.log(`[JavaSidecar] exited (code=${code}, signal=${signal})`)
        this.child = null
        if (this.status.mode === 'java') {
          this.setStatus({
            ...this.status,
            connected: false,
            message: `Java 后端已退出 (code=${code ?? 'null'})`
          })
        }
      })

      const healthy = await this.waitForHealth(freePort, this.config.healthTimeoutMs)
      if (healthy) {
        this.setStatus({
          mode: 'java',
          connected: true,
          port: freePort,
          baseUrl: `http://127.0.0.1:${freePort}`,
          message: `Java 后端已连接 (127.0.0.1:${freePort})`
        })
      } else {
        this.stop()
        this.setStatus({
          mode: 'mock',
          connected: false,
          port: null,
          baseUrl: null,
          message: 'Java 后端健康检查超时，已回退 Mock 模式'
        })
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      this.stop()
      this.setStatus({
        mode: 'mock',
        connected: false,
        port: null,
        baseUrl: null,
        message: `启动失败: ${msg}`
      })
    }

    return this.getStatus()
  }

  /** 轮询 HTTP 健康检查接口 */
  private async waitForHealth(port: number, timeoutMs: number): Promise<boolean> {
    const startTime = Date.now()
    const intervalMs = 500

    while (Date.now() - startTime < timeoutMs) {
      if (!this.child || this.child.exitCode !== null) {
        return false
      }
      const ok = await this.probeHealthOnce(port)
      if (ok) return true
      await new Promise((r) => setTimeout(r, intervalMs))
    }
    return false
  }

  private probeHealthOnce(port: number): Promise<boolean> {
    return new Promise((resolve) => {
      const req = http.get(
        {
          hostname: '127.0.0.1',
          port,
          path: this.config.healthPath,
          timeout: 1500
        },
        (res) => {
          res.resume()
          resolve(res.statusCode !== undefined && res.statusCode >= 200 && res.statusCode < 300)
        }
      )
      req.on('error', () => resolve(false))
      req.on('timeout', () => {
        req.destroy()
        resolve(false)
      })
    })
  }

  /** 应用退出或重启时强制终止子进程，避免残留僵尸 JVM */
  public stop(): void {
    if (!this.child) return
    const pid = this.child.pid
    try {
      if (process.platform === 'win32' && pid) {
        execSync(`taskkill /pid ${pid} /T /F`, { stdio: 'ignore' })
      } else {
        this.child.kill('SIGKILL')
      }
    } catch {
      try {
        this.child.kill('SIGKILL')
      } catch {
        // Process already exited
      }
    } finally {
      this.child = null
      this.port = null
    }
  }
}

export function registerSidecarHandlers(sidecar: JavaSidecarManager): void {
  ipcMain.handle('backend:get-status', () => sidecar.getStatus())
  ipcMain.handle('backend:restart', () => sidecar.start())
}
