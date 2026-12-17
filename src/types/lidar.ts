export type ColorMode = 'height' | 'intensity' | 'solid'
export type CameraView = 'perspective' | 'bev' | 'reset'
export type TransformMode = 'translate' | 'rotate' | 'scale'
export type GroundDisplayMode = 'show' | 'dim' | 'hide'

export interface GroundPlaneInfo {
  plane: [number, number, number, number]
  groundCount: number
  obstacleCount: number
  slopeDeg: number
  durationMs: number
}

export interface PointCloudData {
  positions: Float32Array
  intensities: Float32Array
  count: number
}

export interface BoundingBox3D {
  id: string
  label: string
  /** 中心坐标 [x, y, z]（米，Z-up 右手坐标系） */
  center: [number, number, number]
  /** 尺寸 [length(X), width(Y), height(Z)]（米） */
  size: [number, number, number]
  /** 绕 Z 轴偏航角（弧度） */
  yaw: number
  /** 是否可见（默认 true） */
  visible?: boolean
  /** 可选置信度 */
  score?: number
}

export interface HighlightCondition {
  maxDistance?: number
  minDistance?: number
  origin?: [number, number, number]
  minZ?: number
  maxZ?: number
}

export interface MeasureResult {
  start: [number, number, number]
  end: [number, number, number]
  /** 3D 欧氏空间距离（米） */
  distance: number
  /** XY 平面水平距离（米） */
  horizontalDistance: number
  dx: number
  dy: number
  /** 高度差（米） */
  dz: number
}

export type UIAction =
  | {
      type: 'focus_camera'
      boxId?: string
      position?: [number, number, number]
    }
  | {
      type: 'set_color_mode'
      mode: ColorMode
    }
  | {
      type: 'set_point_size'
      size: number
    }
  | {
      type: 'set_camera_view'
      view: CameraView
    }
  | {
      type: 'highlight_points'
      condition: HighlightCondition | null
    }
  | {
      type: 'select_box'
      boxId: string | null
      transformMode?: TransformMode
    }
  | {
      type: 'update_boxes'
      boxes: BoundingBox3D[]
      mode?: 'add' | 'replace'
    }
  | {
      type: 'modify_box'
      boxId: string
      patch: Partial<Pick<BoundingBox3D, 'label' | 'center' | 'size' | 'yaw'>>
    }
  | {
      type: 'set_box_visibility'
      boxIds: string[] | 'all'
      visible: boolean
    }
  | {
      type: 'delete_boxes'
      boxIds: string[] | 'all'
    }
  | {
      type: 'trigger_auto_detect'
    }

export interface AgentResponse {
  reply: string
  boxes?: BoundingBox3D[]
  ui_actions?: UIAction[]
}

export type AgentProvider = 'qwen' | 'deepseek' | 'openai' | 'ollama' | 'custom' | 'mock'

export interface AgentProfile {
  id: string
  name: string
  provider: AgentProvider
  baseUrl: string
  apiKey: string
  modelName: string
  temperature: number
  systemPrompt?: string
  builtin?: boolean
}

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  timestamp: number
  actions?: UIAction[]
  isStreaming?: boolean
}

export interface BackendStatus {
  mode: 'mock' | 'java'
  connected: boolean
  port: number | null
  baseUrl: string | null
  message: string
}
