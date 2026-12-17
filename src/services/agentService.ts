import type {
  AgentProfile,
  AgentResponse,
  BackendStatus,
  BoundingBox3D,
  CameraView,
  ColorMode,
  UIAction
} from '@/types/lidar'

export interface AgentRequestContext {
  sessionId: string
  agentConfig: AgentProfile
  fileName: string
  pointCount: number
  colorMode: ColorMode
  cameraView: CameraView
  pointSize: number
  boxes: BoundingBox3D[]
  selectedBoxId: string | null
  backendStatus: BackendStatus
}

export interface AgentStreamCallbacks {
  onToken: (chunk: string) => void
  onAction: (action: UIAction) => void
  onError?: (message: string) => void
  onDone?: () => void
}

/**
 * 流式调用 Agent 服务：
 * - 优先请求本地 Spring Boot LangChain4j 通义千问 SSE 接口 POST /api/agent/chat/stream
 * - 若本地后端未启动，自动回退到本地 Mock 规则引擎（同样以打字机流式方式输出）
 */
export async function streamAgentMessage(
  prompt: string,
  context: AgentRequestContext,
  callbacks: AgentStreamCallbacks
): Promise<void> {
  // 用户手动选择了离线 Mock 智能体，直接走本地流式规则引擎
  if (context.agentConfig.provider === 'mock') {
    await runMockStream(prompt, context, callbacks)
    return
  }

  const baseUrl = context.backendStatus.baseUrl ?? 'http://127.0.0.1:8080'

  try {
    const response = await fetch(`${baseUrl}/api/agent/chat/stream`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream'
      },
      body: JSON.stringify({
        sessionId: context.sessionId,
        prompt,
        config: {
          id: context.agentConfig.id,
          name: context.agentConfig.name,
          provider: context.agentConfig.provider,
          baseUrl: context.agentConfig.baseUrl,
          apiKey: context.agentConfig.apiKey,
          modelName: context.agentConfig.modelName,
          temperature: context.agentConfig.temperature,
          systemPrompt: context.agentConfig.systemPrompt ?? ''
        },
        scene: {
          fileName: context.fileName,
          pointCount: context.pointCount,
          colorMode: context.colorMode,
          cameraView: context.cameraView,
          pointSize: context.pointSize,
          selectedBoxId: context.selectedBoxId,
          boxes: context.boxes
        }
      })
    })

    if (!response.ok || !response.body) {
      throw new Error(`HTTP ${response.status}`)
    }

    const reader = response.body.getReader()
    const decoder = new TextDecoder('utf-8')
    let buffer = ''

    while (true) {
      const { value, done } = await reader.read()
      if (done) break

      buffer += decoder.decode(value, { stream: true })
      // 按 SSE 事件块分隔（兼容 \n\n 与 \r\n\r\n）
      const blocks = buffer.split(/\r?\n\r?\n/)
      buffer = blocks.pop() ?? ''

      for (const block of blocks) {
        if (!block.trim()) continue
        dispatchSseBlock(block, callbacks)
      }
    }

    if (buffer.trim()) {
      dispatchSseBlock(buffer, callbacks)
    }
    callbacks.onDone?.()
  } catch {
    // 后端未启动或网络不可达时，优雅回退至本地 Mock 流式引擎
    await runMockStream(prompt, context, callbacks)
  }
}

function dispatchSseBlock(block: string, callbacks: AgentStreamCallbacks): void {
  let eventName = 'message'
  const dataLines: string[] = []

  for (const rawLine of block.split(/\r?\n/)) {
    const line = rawLine.trimEnd()
    if (line.startsWith('event:')) {
      eventName = line.slice(6).trim()
    } else if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trimStart())
    }
  }

  const dataStr = dataLines.join('\n')
  if (!dataStr) return

  try {
    const payload = JSON.parse(dataStr)
    if (eventName === 'token' && typeof payload.text === 'string') {
      callbacks.onToken(payload.text)
    } else if (eventName === 'action' && payload.type) {
      callbacks.onAction(payload as UIAction)
    } else if (eventName === 'error') {
      callbacks.onError?.(payload.message ?? '通义千问流式调用失败')
    }
  } catch {
    // 忽略非 JSON 心跳行
  }
}

/** 模拟打字机流式输出（后端未启动时的本地 Mock 兜底） */
async function runMockStream(
  prompt: string,
  context: AgentRequestContext,
  callbacks: AgentStreamCallbacks
): Promise<void> {
  const res = runMockAgent(prompt, context)

  if (res.ui_actions) {
    for (const action of res.ui_actions) {
      callbacks.onAction(action)
    }
  }

  const chars = Array.from(res.reply)
  for (let i = 0; i < chars.length; i += 2) {
    callbacks.onToken(chars.slice(i, i + 2).join(''))
    await new Promise((r) => setTimeout(r, 18))
  }
  callbacks.onDone?.()
}

/** 预留：从本地 Java 后端以二进制流拉取点云 */
export async function fetchBinaryPointCloud(baseUrl: string, frameId: string): Promise<Uint8Array> {
  const response = await fetch(`${baseUrl}/api/frames/${encodeURIComponent(frameId)}/pointcloud`, {
    method: 'GET',
    headers: { Accept: 'application/octet-stream' }
  })
  if (!response.ok) {
    throw new Error(`拉取点云二进制流失败 (HTTP ${response.status})`)
  }
  const arrayBuffer = await response.arrayBuffer()
  return new Uint8Array(arrayBuffer)
}

/** 本地 Mock 自然语言规则引擎（离线/未启动后端兜底） */
function runMockAgent(rawPrompt: string, context: AgentRequestContext): AgentResponse {
  const text = rawPrompt.trim()
  const lower = text.toLowerCase()
  const actions: UIAction[] = []
  const notes: string[] = []
  let createdBoxes: BoundingBox3D[] | undefined

  if (/俯视|鸟瞰|bev|top/i.test(lower)) {
    actions.push({ type: 'set_camera_view', view: 'bev' })
    notes.push('已将视角切换至俯视图（BEV）')
  } else if (/重置视角|复位|reset/i.test(lower)) {
    actions.push({ type: 'set_camera_view', view: 'reset' })
    notes.push('已重置 3D 观察视角')
  } else if (/透视|自由视角|perspective|3d视角/i.test(lower)) {
    actions.push({ type: 'set_camera_view', view: 'perspective' })
    notes.push('已切换至自由透视视角')
  }

  if (/高度|彩虹|height|z轴/i.test(lower)) {
    actions.push({ type: 'set_color_mode', mode: 'height' })
    notes.push('已切换为按高度（Z 轴彩虹色）着色')
  } else if (/强度|反射|intensity/i.test(lower)) {
    actions.push({ type: 'set_color_mode', mode: 'intensity' })
    notes.push('已切换为按反射强度（Intensity）着色')
  } else if (/单色|纯色|solid/i.test(lower)) {
    actions.push({ type: 'set_color_mode', mode: 'solid' })
    notes.push('已切换为单色工程着色')
  }

  if (/自动标注|一键标注|自动检测|检测一下/i.test(lower)) {
    actions.push({ type: 'trigger_auto_detect' })
    notes.push('已触发一键 AI 3D 目标检测')
  }

  if (/取消高亮|清除高亮|关闭高亮|恢复颜色|clear highlight/i.test(lower)) {
    actions.push({ type: 'highlight_points', condition: null })
    notes.push('已清除点云高亮筛选')
  } else {
    const distMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:米|m)\s*(?:内|以内|范围)?/i)
    if (distMatch && /高亮|突出|筛选|标出|highlight/i.test(lower)) {
      const maxDistance = parseFloat(distMatch[1])
      actions.push({
        type: 'highlight_points',
        condition: { maxDistance }
      })
      notes.push(`已高亮距离传感器原点 ${maxDistance}m 内的点云`)
    }
  }

  if (/聚焦|定位|查看|看下|跳转到|focus/i.test(lower)) {
    const coordMatch = text.match(
      /\[?\s*(-?\d+(?:\.\d+)?)\s*[,，\s]\s*(-?\d+(?:\.\d+)?)\s*[,，\s]\s*(-?\d+(?:\.\d+)?)\s*\]?/
    )
    const targetBox = matchTargetBox(text, context.boxes)

    if (targetBox) {
      actions.push({ type: 'focus_camera', boxId: targetBox.id })
      notes.push(
        `相机已平滑聚焦到 ${targetBox.label} (#${targetBox.id})，中心坐标 [${targetBox.center.join(', ')}]`
      )
    } else if (coordMatch) {
      const position: [number, number, number] = [
        parseFloat(coordMatch[1]),
        parseFloat(coordMatch[2]),
        parseFloat(coordMatch[3])
      ]
      actions.push({ type: 'focus_camera', position })
      notes.push(`相机已聚焦到坐标 [${position.join(', ')}]`)
    } else {
      notes.push('当前场景未找到匹配的标注框 ID，请先加载演示场景或检查右侧标注列表')
    }
  }

  if (/新增|添加|创建|标注一个/i.test(lower) && /框|box|车|行人/i.test(lower)) {
    const isPed = /行人|ped/i.test(lower)
    const nextIdx = context.boxes.length + 1
    const newBox: BoundingBox3D = isPed
      ? {
          id: `ped-${nextIdx}`,
          label: 'Pedestrian',
          center: [8.5, -3.4, 0.9],
          size: [0.75, 0.75, 1.75],
          yaw: 0.3,
          visible: true,
          score: 0.91
        }
      : {
          id: `car-${nextIdx}`,
          label: 'Car',
          center: [15.5, 2.0, 0.85],
          size: [4.4, 1.9, 1.56],
          yaw: 0.05,
          visible: true,
          score: 0.94
        }

    createdBoxes = [newBox]
    actions.push({ type: 'update_boxes', mode: 'add', boxes: [newBox] })
    actions.push({ type: 'focus_camera', boxId: newBox.id })
    notes.push(`已新增 ${newBox.label} 标注框 (#${newBox.id}) 并自动聚焦`)
  }

  if (actions.length > 0) {
    return {
      reply: notes.join('；') + '。（当前为本地 Mock 模式）',
      boxes: createdBoxes,
      ui_actions: actions
    }
  }

  const boxSummary =
    context.boxes.length > 0
      ? context.boxes.map((b) => `${b.label}(#${b.id})`).join('、')
      : '暂无标注框'

  return {
    reply:
      `当前场景「${context.fileName}」包含 ${context.pointCount.toLocaleString()} 个点，标注目标：${boxSummary}。` +
      `你可以直接输入指令，例如：“切换到俯视图”、“按高度着色”、“聚焦到 1 号车辆”、“高亮 15 米内的点”或“一键自动标注”。`
  }
}

function matchTargetBox(text: string, boxes: BoundingBox3D[]): BoundingBox3D | undefined {
  if (boxes.length === 0) return undefined
  const lower = text.toLowerCase()

  const exact = boxes.find((b) => lower.includes(b.id.toLowerCase()))
  if (exact) return exact

  const numMatch = text.match(/(\d+)/)
  if (numMatch) {
    const num = numMatch[1]
    const byIdSuffix = boxes.find((b) => b.id.endsWith(`-${num}`) || b.id === num)
    if (byIdSuffix) return byIdSuffix

    const idx = parseInt(num, 10) - 1
    if (/车|car/i.test(lower)) {
      const cars = boxes.filter((b) => b.label.toLowerCase() === 'car')
      if (cars[idx]) return cars[idx]
    }
    if (boxes[idx]) return boxes[idx]
  }

  if (/行人|ped/i.test(lower)) {
    return boxes.find((b) => b.label.toLowerCase().includes('ped'))
  }
  if (/车|car/i.test(lower)) {
    return boxes.find((b) => b.label.toLowerCase().includes('car'))
  }

  return undefined
}
