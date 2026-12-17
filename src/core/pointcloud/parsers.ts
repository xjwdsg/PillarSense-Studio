import type { PointCloudData } from '@/types/lidar'

/**
 * 解析 KITTI .bin 格式点云（紧凑的 Float32 四元组 [x, y, z, intensity]）
 */
export function parseKittiBin(input: ArrayBuffer | Uint8Array): PointCloudData {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input)
  const strideBytes = 16 // 4 * float32
  const count = Math.floor(bytes.byteLength / strideBytes)

  if (count === 0) {
    throw new Error('KITTI .bin 文件为空或字节数不足 16 字节')
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, count * strideBytes)
  const positions = new Float32Array(count * 3)
  const intensities = new Float32Array(count)

  for (let i = 0; i < count; i++) {
    const offset = i * strideBytes
    const x = view.getFloat32(offset, true)
    const y = view.getFloat32(offset + 4, true)
    const z = view.getFloat32(offset + 8, true)
    const intensity = view.getFloat32(offset + 12, true)

    positions[i * 3] = Number.isFinite(x) ? x : 0
    positions[i * 3 + 1] = Number.isFinite(y) ? y : 0
    positions[i * 3 + 2] = Number.isFinite(z) ? z : 0
    intensities[i] = Number.isFinite(intensity) ? intensity : 0
  }

  return { positions, intensities, count }
}

interface PcdHeader {
  fields: string[]
  sizes: number[]
  types: string[]
  counts: number[]
  points: number
  dataFormat: 'ascii' | 'binary' | 'binary_compressed'
  headerByteLength: number
}

function parsePcdHeader(bytes: Uint8Array): PcdHeader {
  // 扫描 header 区域（通常在文件开头 4KB 内，最大扫描 64KB）
  const maxHeaderScan = Math.min(bytes.byteLength, 65536)
  const decoder = new TextDecoder('ascii')
  const headerSlice = decoder.decode(bytes.subarray(0, maxHeaderScan))

  const lines = headerSlice.split(/\r?\n/)
  let fields: string[] = []
  let sizes: number[] = []
  let types: string[] = []
  let counts: number[] = []
  let points = 0
  let width = 0
  let height = 1
  let dataFormat: PcdHeader['dataFormat'] = 'ascii'
  let dataLineIndex = -1

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const tokens = trimmed.split(/\s+/)
    const key = tokens[0].toUpperCase()

    switch (key) {
      case 'FIELDS':
        fields = tokens.slice(1).map((f) => f.toLowerCase())
        break
      case 'SIZE':
        sizes = tokens.slice(1).map((v) => parseInt(v, 10))
        break
      case 'TYPE':
        types = tokens.slice(1).map((t) => t.toUpperCase())
        break
      case 'COUNT':
        counts = tokens.slice(1).map((v) => parseInt(v, 10))
        break
      case 'WIDTH':
        width = parseInt(tokens[1], 10) || 0
        break
      case 'HEIGHT':
        height = parseInt(tokens[1], 10) || 1
        break
      case 'POINTS':
        points = parseInt(tokens[1], 10) || 0
        break
      case 'DATA':
        dataFormat = (tokens[1]?.toLowerCase() ?? 'ascii') as PcdHeader['dataFormat']
        dataLineIndex = i
        break
    }

    if (dataLineIndex !== -1) break
  }

  if (dataLineIndex === -1) {
    throw new Error('无效的 PCD 文件：未找到 DATA 头部字段')
  }

  if (counts.length === 0) {
    counts = fields.map(() => 1)
  }
  if (points <= 0) {
    points = width * height
  }

  // 精确查找 DATA 行结束后的字节偏移量
  const dataMarker = /^DATA\s+\S+\r?\n/m
  const match = dataMarker.exec(headerSlice)
  const headerByteLength = match ? match.index + match[0].length : 0

  return {
    fields,
    sizes,
    types,
    counts,
    points,
    dataFormat,
    headerByteLength
  }
}

function readTypedScalar(
  view: DataView,
  offset: number,
  size: number,
  type: string
): number {
  if (type === 'F') {
    if (size === 4) return view.getFloat32(offset, true)
    if (size === 8) return view.getFloat64(offset, true)
  } else if (type === 'I') {
    if (size === 1) return view.getInt8(offset)
    if (size === 2) return view.getInt16(offset, true)
    if (size === 4) return view.getInt32(offset, true)
  } else if (type === 'U') {
    if (size === 1) return view.getUint8(offset)
    if (size === 2) return view.getUint16(offset, true)
    if (size === 4) return view.getUint32(offset, true)
  }
  return 0
}

/**
 * 解析 PCD 点云文件（支持 DATA ascii 与 DATA binary）
 */
export function parsePcd(input: ArrayBuffer | Uint8Array): PointCloudData {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input)
  const header = parsePcdHeader(bytes)

  const xIdx = header.fields.indexOf('x')
  const yIdx = header.fields.indexOf('y')
  const zIdx = header.fields.indexOf('z')
  const iIdx = header.fields.findIndex(
    (f) => f === 'intensity' || f === 'i' || f === 'reflectivity'
  )

  if (xIdx === -1 || yIdx === -1 || zIdx === -1) {
    throw new Error('PCD 文件缺少 x/y/z 坐标字段')
  }

  if (header.dataFormat === 'binary_compressed') {
    throw new Error('暂不支持 binary_compressed 压缩 PCD，请先转为 ascii 或 binary PCD')
  }

  if (header.dataFormat === 'ascii') {
    const decoder = new TextDecoder('utf-8')
    const bodyText = decoder.decode(bytes.subarray(header.headerByteLength))
    const lines = bodyText.split(/\r?\n/)

    // 计算每个字段在 ASCII token 中的起始索引（处理 COUNT > 1 的情况）
    const tokenOffsets: number[] = []
    let cursor = 0
    for (let f = 0; f < header.fields.length; f++) {
      tokenOffsets.push(cursor)
      cursor += header.counts[f] ?? 1
    }

    const xTok = tokenOffsets[xIdx]
    const yTok = tokenOffsets[yIdx]
    const zTok = tokenOffsets[zIdx]
    const iTok = iIdx !== -1 ? tokenOffsets[iIdx] : -1

    const estimated = header.points > 0 ? header.points : lines.length
    const positions = new Float32Array(estimated * 3)
    const intensities = new Float32Array(estimated)

    let validCount = 0
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim()
      if (!line) continue
      const parts = line.split(/\s+/)
      if (parts.length <= Math.max(xTok, yTok, zTok)) continue

      const x = parseFloat(parts[xTok])
      const y = parseFloat(parts[yTok])
      const z = parseFloat(parts[zTok])
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue

      if (validCount >= estimated) break
      positions[validCount * 3] = x
      positions[validCount * 3 + 1] = y
      positions[validCount * 3 + 2] = z
      intensities[validCount] = iTok !== -1 && parts[iTok] !== undefined ? parseFloat(parts[iTok]) || 0 : 0.5
      validCount++
    }

    return {
      positions: positions.subarray(0, validCount * 3),
      intensities: intensities.subarray(0, validCount),
      count: validCount
    }
  }

  // DATA binary
  const fieldByteOffsets: number[] = []
  let pointStride = 0
  for (let f = 0; f < header.fields.length; f++) {
    fieldByteOffsets.push(pointStride)
    pointStride += (header.sizes[f] ?? 4) * (header.counts[f] ?? 1)
  }

  const availableBytes = bytes.byteLength - header.headerByteLength
  const maxPoints = pointStride > 0 ? Math.floor(availableBytes / pointStride) : 0
  const count = header.points > 0 ? Math.min(header.points, maxPoints) : maxPoints

  const positions = new Float32Array(count * 3)
  const intensities = new Float32Array(count)
  const view = new DataView(bytes.buffer, bytes.byteOffset + header.headerByteLength, count * pointStride)

  let validCount = 0
  for (let i = 0; i < count; i++) {
    const base = i * pointStride
    const x = readTypedScalar(view, base + fieldByteOffsets[xIdx], header.sizes[xIdx], header.types[xIdx])
    const y = readTypedScalar(view, base + fieldByteOffsets[yIdx], header.sizes[yIdx], header.types[yIdx])
    const z = readTypedScalar(view, base + fieldByteOffsets[zIdx], header.sizes[zIdx], header.types[zIdx])
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue

    positions[validCount * 3] = x
    positions[validCount * 3 + 1] = y
    positions[validCount * 3 + 2] = z
    intensities[validCount] =
      iIdx !== -1
        ? readTypedScalar(view, base + fieldByteOffsets[iIdx], header.sizes[iIdx], header.types[iIdx])
        : 0.5
    validCount++
  }

  return {
    positions: positions.subarray(0, validCount * 3),
    intensities: intensities.subarray(0, validCount),
    count: validCount
  }
}

/**
 * 解析 NumPy .npy 格式点云（支持 v1.0 / v2.0 / v3.0，支持 float32 / float64，shape 为 [N, 3] 或 [N, >=4]）
 */
export function parseNpy(input: ArrayBuffer | Uint8Array): PointCloudData {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input)
  if (
    bytes.byteLength < 10 ||
    bytes[0] !== 0x93 ||
    bytes[1] !== 0x4e || // N
    bytes[2] !== 0x55 || // U
    bytes[3] !== 0x4d || // M
    bytes[4] !== 0x50 || // P
    bytes[5] !== 0x59    // Y
  ) {
    throw new Error('无效的 .npy 文件：缺少 NUMPY 文件头魔数')
  }

  const majorVersion = bytes[6]
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let headerLen = 0
  let headerOffset = 10

  if (majorVersion === 1) {
    headerLen = view.getUint16(8, true)
    headerOffset = 10
  } else if (majorVersion === 2 || majorVersion === 3) {
    headerLen = view.getUint32(8, true)
    headerOffset = 12
  } else {
    throw new Error(`不支持的 .npy 版本: ${majorVersion}.${bytes[7]}`)
  }

  const dataOffset = headerOffset + headerLen
  if (dataOffset >= bytes.byteLength) {
    throw new Error('无效的 .npy 文件：头部长度超出文件大小')
  }

  const headerStr = new TextDecoder('latin1').decode(bytes.subarray(headerOffset, dataOffset))

  const descrMatch = headerStr.match(/'descr'\s*:\s*'([^']+)'/)
  const fortranMatch = headerStr.match(/'fortran_order'\s*:\s*(True|False)/)
  const shapeMatch = headerStr.match(/'shape'\s*:\s*\(([^)]*)\)/)

  if (!descrMatch || !shapeMatch) {
    throw new Error(`无法解析 .npy 头部元数据: ${headerStr.trim()}`)
  }

  const descr = descrMatch[1]
  const isFortran = fortranMatch?.[1] === 'True'
  const dims = shapeMatch[1]
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => parseInt(s, 10))

  if (dims.length !== 2 || dims[0] <= 0 || dims[1] < 3) {
    throw new Error(`点云 .npy 形状应为 (N, 3+) 二维数组，当前为 (${dims.join(', ')})`)
  }

  const littleEndian = !descr.startsWith('>')
  const typeCode = descr.replace(/^[<>=|]/, '')
  let elemBytes = 4
  let isFloat64 = false
  if (typeCode === 'f4') {
    elemBytes = 4
    isFloat64 = false
  } else if (typeCode === 'f8') {
    elemBytes = 8
    isFloat64 = true
  } else {
    throw new Error(`暂不支持的 .npy 数据类型 ${descr}（仅支持 float32 / float64）`)
  }

  const count = dims[0]
  const cols = dims[1]
  const neededBytes = count * cols * elemBytes
  if (bytes.byteLength - dataOffset < neededBytes) {
    throw new Error('.npy 数据区字节数不足，文件可能已损坏')
  }

  const dataView = new DataView(bytes.buffer, bytes.byteOffset + dataOffset, neededBytes)
  const readVal = (row: number, col: number): number => {
    const idx = isFortran ? col * count + row : row * cols + col
    const bytePos = idx * elemBytes
    return isFloat64
      ? dataView.getFloat64(bytePos, littleEndian)
      : dataView.getFloat32(bytePos, littleEndian)
  }

  const positions = new Float32Array(count * 3)
  const intensities = new Float32Array(count)
  let validCount = 0

  for (let i = 0; i < count; i++) {
    const x = readVal(i, 0)
    const y = readVal(i, 1)
    const z = readVal(i, 2)
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue

    positions[validCount * 3] = x
    positions[validCount * 3 + 1] = y
    positions[validCount * 3 + 2] = z
    const intensity = cols >= 4 ? readVal(i, 3) : 0.5
    intensities[validCount] = Number.isFinite(intensity) ? intensity : 0.5
    validCount++
  }

  return {
    positions: positions.subarray(0, validCount * 3),
    intensities: intensities.subarray(0, validCount),
    count: validCount
  }
}

/**
 * 根据文件扩展名自动选择解析器
 */
export function parsePointCloudFile(fileName: string, buffer: Uint8Array): PointCloudData {
  const lower = fileName.toLowerCase()
  if (lower.endsWith('.bin')) {
    return parseKittiBin(buffer)
  }
  if (lower.endsWith('.pcd')) {
    return parsePcd(buffer)
  }
  if (lower.endsWith('.npy')) {
    return parseNpy(buffer)
  }
  throw new Error(`不支持的点云文件格式: ${fileName}（支持 .pcd / .bin / .npy）`)
}
