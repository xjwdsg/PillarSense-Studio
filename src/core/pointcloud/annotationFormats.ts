import type { BoundingBox3D } from '@/types/lidar'

export interface JsonAnnotationEnvelope {
  version: string
  frame: string
  coordinateSystem: 'lidar_z_up'
  exportedAt: string
  boxes: BoundingBox3D[]
}

/**
 * 序列化当前帧标注为 JSON 字符串
 */
export function serializeAnnotationsToJson(boxes: BoundingBox3D[], frameName: string): string {
  const payload: JsonAnnotationEnvelope = {
    version: '1.0',
    frame: frameName,
    coordinateSystem: 'lidar_z_up',
    exportedAt: new Date().toISOString(),
    boxes: boxes.map((b) => ({
      id: b.id,
      label: b.label,
      center: [
        Number(b.center[0].toFixed(3)),
        Number(b.center[1].toFixed(3)),
        Number(b.center[2].toFixed(3))
      ],
      size: [
        Number(b.size[0].toFixed(3)),
        Number(b.size[1].toFixed(3)),
        Number(b.size[2].toFixed(3))
      ],
      yaw: Number(b.yaw.toFixed(4)),
      visible: b.visible !== false,
      ...(b.score !== undefined ? { score: Number(b.score.toFixed(3)) } : {})
    }))
  }
  return JSON.stringify(payload, null, 2)
}

/**
 * 序列化当前帧标注为标准 KITTI .txt 格式（LiDAR Z-up 坐标系，15/16 列）：
 * <type> <truncated> <occluded> <alpha> <bbox_l> <bbox_t> <bbox_r> <bbox_b> <h> <w> <l> <x> <y> <z> <yaw> [score]
 */
export function serializeAnnotationsToKitti(boxes: BoundingBox3D[]): string {
  return boxes
    .map((b) => {
      const label = b.label.replace(/\s+/g, '_') || 'Car'
      const [l, w, h] = b.size
      const [x, y, z] = b.center
      const base = [
        label,
        '0.00',
        '0',
        '0.00',
        '0.00',
        '0.00',
        '0.00',
        '0.00',
        h.toFixed(3),
        w.toFixed(3),
        l.toFixed(3),
        x.toFixed(3),
        y.toFixed(3),
        z.toFixed(3),
        b.yaw.toFixed(4)
      ]
      if (b.score !== undefined && Number.isFinite(b.score)) {
        base.push(b.score.toFixed(3))
      }
      return base.join(' ')
    })
    .join('\n')
}

/**
 * 解析 JSON 标注文件（兼容 { boxes: [...] } 对象格式或纯 BoundingBox3D[] 数组）
 */
export function parseJsonAnnotations(content: string): BoundingBox3D[] {
  const parsed = JSON.parse(content) as unknown
  const rawList = Array.isArray(parsed)
    ? parsed
    : typeof parsed === 'object' && parsed !== null && Array.isArray((parsed as { boxes?: unknown }).boxes)
      ? (parsed as { boxes: unknown[] }).boxes
      : null

  if (!rawList) {
    throw new Error('JSON 标注文件格式无效：需要包含 boxes 数组或直接为标注框数组')
  }

  const boxes: BoundingBox3D[] = []
  rawList.forEach((item, index) => {
    if (typeof item !== 'object' || item === null) return
    const obj = item as Record<string, unknown>
    const center = Array.isArray(obj.center) ? obj.center.map(Number) : []
    const size = Array.isArray(obj.size) ? obj.size.map(Number) : []
    if (center.length < 3 || size.length < 3) return
    if (center.some((v) => !Number.isFinite(v)) || size.some((v) => !Number.isFinite(v))) return

    const label = typeof obj.label === 'string' && obj.label.trim() ? obj.label.trim() : 'Car'
    const id =
      typeof obj.id === 'string' && obj.id.trim()
        ? obj.id.trim()
        : `${label.toLowerCase()}-${index + 1}`
    const yaw = Number.isFinite(Number(obj.yaw)) ? Number(obj.yaw) : 0
    const score = obj.score !== undefined && Number.isFinite(Number(obj.score)) ? Number(obj.score) : undefined

    boxes.push({
      id,
      label,
      center: [center[0], center[1], center[2]],
      size: [Math.max(0.2, size[0]), Math.max(0.2, size[1]), Math.max(0.2, size[2])],
      yaw,
      visible: obj.visible !== false,
      ...(score !== undefined ? { score } : {})
    })
  })

  return boxes
}

/**
 * 解析标准 KITTI .txt 标注文件（15 或 16 列）
 */
export function parseKittiAnnotations(content: string): BoundingBox3D[] {
  const lines = content.split(/\r?\n/)
  const boxes: BoundingBox3D[] = []

  lines.forEach((line, idx) => {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) return
    const cols = trimmed.split(/\s+/)
    if (cols.length < 15) return

    const label = cols[0]
    if (label === 'DontCare') return

    const h = parseFloat(cols[8])
    const w = parseFloat(cols[9])
    const l = parseFloat(cols[10])
    const x = parseFloat(cols[11])
    const y = parseFloat(cols[12])
    const z = parseFloat(cols[13])
    const yaw = parseFloat(cols[14])
    const score = cols[15] !== undefined ? parseFloat(cols[15]) : undefined

    if ([h, w, l, x, y, z, yaw].some((v) => !Number.isFinite(v))) return

    const prefix = label.toLowerCase().slice(0, 3) || 'box'
    boxes.push({
      id: `kitti-${prefix}-${idx + 1}`,
      label,
      center: [Number(x.toFixed(3)), Number(y.toFixed(3)), Number(z.toFixed(3))],
      size: [
        Math.max(0.2, Number(l.toFixed(3))),
        Math.max(0.2, Number(w.toFixed(3))),
        Math.max(0.2, Number(h.toFixed(3)))
      ],
      yaw: Number(yaw.toFixed(4)),
      visible: true,
      ...(score !== undefined && Number.isFinite(score) ? { score } : {})
    })
  })

  return boxes
}

/**
 * 根据文件名扩展名自动解析 JSON 或 KITTI .txt 标注
 */
export function parseAnnotationsFile(fileName: string, content: string): BoundingBox3D[] {
  const lower = fileName.toLowerCase()
  if (lower.endsWith('.json')) {
    return parseJsonAnnotations(content)
  }
  if (lower.endsWith('.txt')) {
    return parseKittiAnnotations(content)
  }
  // 无扩展名时按首字符自动探测
  const trimmed = content.trim()
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return parseJsonAnnotations(content)
  }
  return parseKittiAnnotations(content)
}

/** 根据当前点云文件名生成默认导出文件名 */
export function buildDefaultAnnotationFileName(
  pointCloudFileName: string,
  format: 'json' | 'kitti'
): string {
  const clean = pointCloudFileName
    .replace(/\s*\(.*?\)\s*/g, '')
    .replace(/\.(pcd|bin|npy)$/i, '')
    .trim()
  const base = clean || 'frame_annotations'
  return format === 'json' ? `${base}.json` : `${base}.txt`
}
