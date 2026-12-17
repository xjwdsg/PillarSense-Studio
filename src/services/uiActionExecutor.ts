import type { UIAction } from '@/types/lidar'
import type { useSceneStore } from '@/stores/useSceneStore'

type SceneStore = ReturnType<typeof useSceneStore>

/**
 * 统一执行 Agent 返回的 UIAction 指令集（支持全部 11 类 3D 视口控制指令）
 */
export function executeUIActions(actions: UIAction[], sceneStore: SceneStore): void {
  for (const action of actions) {
    switch (action.type) {
      case 'set_color_mode':
        sceneStore.setColorMode(action.mode)
        break
      case 'set_point_size':
        sceneStore.setPointSize(action.size)
        break
      case 'set_camera_view':
        sceneStore.setCameraView(action.view)
        break
      case 'highlight_points':
        sceneStore.setHighlightCondition(action.condition)
        break
      case 'select_box':
        sceneStore.selectBox(action.boxId)
        if (action.transformMode) {
          sceneStore.setTransformMode(action.transformMode)
        }
        break
      case 'update_boxes':
        if (action.mode === 'replace') {
          sceneStore.replaceBoxes(action.boxes)
        } else {
          sceneStore.addBoxes(action.boxes)
        }
        break
      case 'modify_box':
        sceneStore.modifyBox(action.boxId, action.patch)
        break
      case 'set_box_visibility':
        sceneStore.setBoxVisibility(action.boxIds, action.visible)
        break
      case 'delete_boxes':
        sceneStore.deleteBoxes(action.boxIds)
        break
      case 'focus_camera':
        if (action.boxId) {
          sceneStore.focusBox(action.boxId)
        } else if (action.position) {
          sceneStore.focusPosition(action.position)
        }
        break
      case 'trigger_auto_detect':
        void sceneStore.runAutoDetect()
        break
    }
  }
}

/** 将 UIAction 格式化为聊天区可展示的紧凑标签文案 */
export function formatUIActionTag(action: UIAction): string {
  switch (action.type) {
    case 'set_color_mode': {
      const map = { height: '高度着色', intensity: '强度着色', solid: '单色模式' }
      return `set_color_mode: ${map[action.mode]}`
    }
    case 'set_point_size':
      return `set_point_size: ${action.size.toFixed(2)}`
    case 'set_camera_view': {
      const map = { perspective: '自由透视', bev: '俯视图 (BEV)', reset: '重置视角' }
      return `set_camera_view: ${map[action.view]}`
    }
    case 'focus_camera':
      if (action.boxId) return `focus_camera: #${action.boxId}`
      if (action.position) return `focus_camera: [${action.position.join(', ')}]`
      return 'focus_camera'
    case 'highlight_points':
      if (!action.condition) return 'highlight_points: 清除高亮'
      if (action.condition.maxDistance !== undefined) {
        return `highlight_points: ≤ ${action.condition.maxDistance}m`
      }
      if (action.condition.minZ !== undefined || action.condition.maxZ !== undefined) {
        return `highlight_points: Z [${action.condition.minZ ?? '-∞'}, ${action.condition.maxZ ?? '+∞'}]`
      }
      return 'highlight_points: 自定义条件'
    case 'select_box':
      return action.boxId
        ? `select_box: #${action.boxId}${action.transformMode ? ` (${action.transformMode})` : ''}`
        : 'select_box: 取消选中'
    case 'update_boxes':
      return `update_boxes: ${action.mode === 'replace' ? '覆盖' : '新增'} ${action.boxes.length} 个框`
    case 'modify_box':
      return `modify_box: #${action.boxId}`
    case 'set_box_visibility':
      return `set_box_visibility: ${action.visible ? '显示' : '隐藏'} (${action.boxIds === 'all' ? '全部' : action.boxIds.join(',')})`
    case 'delete_boxes':
      return `delete_boxes: ${action.boxIds === 'all' ? '清空全部' : action.boxIds.join(',')}`
    case 'trigger_auto_detect':
      return 'trigger_auto_detect: 一键 AI 标注'
  }
}
