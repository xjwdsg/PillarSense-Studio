import { defineStore } from 'pinia'
import { computed, reactive, ref, watch } from 'vue'
import type { AgentProfile, ChatMessage } from '@/types/lidar'
import { streamAgentMessage } from '@/services/agentService'
import { executeUIActions } from '@/services/uiActionExecutor'
import { useSceneStore } from './useSceneStore'

const STORAGE_PROFILES_KEY = 'lidar-agent-profiles-v1'
const STORAGE_ACTIVE_KEY = 'lidar-agent-active-profile-v1'

const DEFAULT_PROFILES: AgentProfile[] = [
  {
    id: 'qwen-default',
    name: '通义千问 (Qwen)',
    provider: 'qwen',
    baseUrl: 'https://cn-beijing.maas.qianwenaiapi.com/compatible-mode/v1',
    apiKey: '',
    modelName: 'qwen4-35b-a3b',
    temperature: 0.2,
    systemPrompt: '',
    builtin: true
  },
  {
    id: 'deepseek-default',
    name: 'DeepSeek',
    provider: 'deepseek',
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: '',
    modelName: 'deepseek-chat',
    temperature: 0.2,
    systemPrompt: '',
    builtin: true
  },
  {
    id: 'ollama-default',
    name: '本地 Ollama (免 Key)',
    provider: 'ollama',
    baseUrl: 'http://127.0.0.1:11434/v1',
    apiKey: '',
    modelName: 'qwen2.5:7b',
    temperature: 0.2,
    systemPrompt: '',
    builtin: true
  },
  {
    id: 'mock-local',
    name: '离线规则引擎 (Mock)',
    provider: 'mock',
    baseUrl: '',
    apiKey: '',
    modelName: 'local-rules',
    temperature: 0,
    systemPrompt: '',
    builtin: true
  }
]

function loadSavedProfiles(): AgentProfile[] {
  try {
    const raw = localStorage.getItem(STORAGE_PROFILES_KEY)
    if (!raw) return DEFAULT_PROFILES.map((p) => ({ ...p }))
    const parsed = JSON.parse(raw) as AgentProfile[]
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_PROFILES.map((p) => ({ ...p }))
}

function loadActiveProfileId(profiles: AgentProfile[]): string {
  try {
    const saved = localStorage.getItem(STORAGE_ACTIVE_KEY)
    if (saved && profiles.some((p) => p.id === saved)) {
      return saved
    }
  } catch {
    // ignore
  }
  return profiles[0].id
}

export const useAgentStore = defineStore('agent', () => {
  const sessionId = ref(`session-${Date.now()}`)

  const profiles = ref<AgentProfile[]>(loadSavedProfiles())
  const activeProfileId = ref<string>(loadActiveProfileId(profiles.value))

  const activeProfile = computed<AgentProfile>(
    () => profiles.value.find((p) => p.id === activeProfileId.value) ?? profiles.value[0]
  )

  const needsApiKey = computed<boolean>(() => {
    const p = activeProfile.value
    if (p.provider === 'mock' || p.provider === 'ollama') return false
    return !p.apiKey.trim()
  })

  watch(
    profiles,
    (val) => {
      try {
        localStorage.setItem(STORAGE_PROFILES_KEY, JSON.stringify(val))
      } catch {
        // ignore
      }
    },
    { deep: true }
  )

  watch(activeProfileId, (val) => {
    try {
      localStorage.setItem(STORAGE_ACTIVE_KEY, val)
    } catch {
      // ignore
    }
  })

  const messages = ref<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      content:
        '你好，我是 LiDAR 智能检视助手。你可以在上方自由切换或新增智能体（通义千问 / DeepSeek / Ollama / 自定义 OpenAI 兼容模型），点击 ⚙ 即可填写模型参数与 API Key。',
      timestamp: Date.now()
    }
  ])

  const isLoading = ref(false)

  function selectProfile(id: string): void {
    if (profiles.value.some((p) => p.id === id)) {
      activeProfileId.value = id
    }
  }

  function updateActiveProfile(patch: Partial<Omit<AgentProfile, 'id' | 'builtin'>>): void {
    const idx = profiles.value.findIndex((p) => p.id === activeProfileId.value)
    if (idx === -1) return
    profiles.value[idx] = {
      ...profiles.value[idx],
      ...patch
    }
  }

  function addCustomProfile(): AgentProfile {
    const seq = profiles.value.filter((p) => !p.builtin).length + 1
    const created: AgentProfile = {
      id: `custom-${Date.now()}`,
      name: `自定义智能体 #${seq}`,
      provider: 'custom',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: '',
      modelName: 'gpt-4o-mini',
      temperature: 0.2,
      systemPrompt: '',
      builtin: false
    }
    profiles.value.push(created)
    activeProfileId.value = created.id
    return created
  }

  function deleteProfile(id: string): void {
    const target = profiles.value.find((p) => p.id === id)
    if (!target || target.builtin) return
    profiles.value = profiles.value.filter((p) => p.id !== id)
    if (activeProfileId.value === id) {
      activeProfileId.value = profiles.value[0]?.id ?? 'qwen-default'
    }
  }

  async function sendMessage(text: string): Promise<void> {
    const trimmed = text.trim()
    if (!trimmed || isLoading.value) return

    const sceneStore = useSceneStore()

    messages.value.push({
      id: `user-${Date.now()}`,
      role: 'user',
      content: trimmed,
      timestamp: Date.now()
    })

    const assistantMsg = reactive<ChatMessage>({
      id: `assistant-${Date.now()}`,
      role: 'assistant',
      content: '',
      timestamp: Date.now(),
      actions: [],
      isStreaming: true
    })
    messages.value.push(assistantMsg)

    isLoading.value = true
    try {
      await streamAgentMessage(
        trimmed,
        {
          sessionId: sessionId.value,
          agentConfig: { ...activeProfile.value },
          fileName: sceneStore.fileName,
          pointCount: sceneStore.pointCount,
          colorMode: sceneStore.colorMode,
          cameraView: sceneStore.cameraView,
          pointSize: sceneStore.pointSize,
          boxes: sceneStore.boxes,
          selectedBoxId: sceneStore.selectedBoxId,
          backendStatus: sceneStore.backendStatus
        },
        {
          onToken: (chunk) => {
            assistantMsg.content += chunk
          },
          onAction: (action) => {
            assistantMsg.actions?.push(action)
            executeUIActions([action], sceneStore)
          },
          onError: (errMsg) => {
            assistantMsg.content += (assistantMsg.content ? '\n' : '') + `⚠️ ${errMsg}`
          }
        }
      )

      if (!assistantMsg.content.trim() && assistantMsg.actions && assistantMsg.actions.length > 0) {
        assistantMsg.content = '已为您执行上述 3D 视口操作。'
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      assistantMsg.content = `执行失败：${msg}`
    } finally {
      assistantMsg.isStreaming = false
      isLoading.value = false
    }
  }

  function clearHistory(): void {
    sessionId.value = `session-${Date.now()}`
    messages.value = messages.value.slice(0, 1)
  }

  return {
    profiles,
    activeProfileId,
    activeProfile,
    needsApiKey,
    messages,
    isLoading,
    selectProfile,
    updateActiveProfile,
    addCustomProfile,
    deleteProfile,
    sendMessage,
    clearHistory
  }
})
