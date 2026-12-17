<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import {
  Send,
  Bot,
  User,
  Zap,
  Trash2,
  Settings2,
  Plus,
  Eye,
  EyeOff,
  AlertTriangle,
  Check
} from 'lucide-vue-next'
import { useAgentStore } from '@/stores/useAgentStore'
import { formatUIActionTag } from '@/services/uiActionExecutor'

const agentStore = useAgentStore()
const inputText = ref('')
const scrollContainer = ref<HTMLElement | null>(null)
const showConfig = ref(false)
const showApiKey = ref(false)

const quickCommands = [
  '切换到俯视图',
  '按高度着色',
  '一键自动标注',
  '高亮 15 米内的点',
  '清除高亮',
  '按强度着色'
]

async function handleSend(preset?: string): Promise<void> {
  const text = preset ?? inputText.value
  if (!text.trim()) return
  if (!preset) {
    inputText.value = ''
  }
  await agentStore.sendMessage(text)
}

function handleAddAgent(): void {
  agentStore.addCustomProfile()
  showConfig.value = true
}

function handleProfileChange(event: Event): void {
  const target = event.target as HTMLSelectElement
  agentStore.selectProfile(target.value)
}

watch(
  () => {
    const last = agentStore.messages[agentStore.messages.length - 1]
    return `${agentStore.messages.length}:${last?.content.length ?? 0}:${last?.actions?.length ?? 0}`
  },
  async () => {
    await nextTick()
    if (scrollContainer.value) {
      scrollContainer.value.scrollTop = scrollContainer.value.scrollHeight
    }
  }
)
</script>

<template>
  <div class="flex flex-col h-full min-h-0">
    <!-- 顶部智能体选择与配置栏 -->
    <div class="px-3 py-2 border-b border-[#2b3445] bg-[#131820] flex items-center gap-1.5 text-[11px]">
      <select
        :value="agentStore.activeProfileId"
        class="flex-1 min-w-0 h-7 px-2 rounded bg-[#0d1117] border border-[#2b3445] focus:border-sky-500 focus:outline-none text-[#e6edf3] text-[11px]"
        title="切换当前使用的智能体"
        @change="handleProfileChange"
      >
        <option v-for="p in agentStore.profiles" :key="p.id" :value="p.id">
          {{ p.name }}{{ p.modelName ? ` · ${p.modelName}` : '' }}
        </option>
      </select>

      <button
        type="button"
        class="h-7 px-2 rounded border flex items-center gap-1 transition-colors shrink-0"
        :class="
          showConfig
            ? 'bg-sky-500/20 border-sky-500/50 text-sky-300'
            : 'bg-[#1c2330] border-[#2b3445] text-[#8b949e] hover:text-[#e6edf3]'
        "
        title="配置当前智能体参数（Base URL / API Key / Model）"
        @click="showConfig = !showConfig"
      >
        <Settings2 class="w-3.5 h-3.5" />
        <span>配置</span>
      </button>

      <button
        type="button"
        class="h-7 w-7 rounded bg-[#1c2330] hover:bg-[#263042] border border-[#2b3445] text-[#8b949e] hover:text-sky-300 flex items-center justify-center transition-colors shrink-0"
        title="新增自定义智能体"
        @click="handleAddAgent"
      >
        <Plus class="w-3.5 h-3.5" />
      </button>

      <button
        type="button"
        class="h-7 w-7 rounded bg-[#1c2330] hover:bg-[#263042] border border-[#2b3445] text-[#8b949e] hover:text-[#e6edf3] flex items-center justify-center transition-colors shrink-0"
        title="清空对话记录"
        @click="agentStore.clearHistory()"
      >
        <Trash2 class="w-3.5 h-3.5" />
      </button>
    </div>

    <!-- 未填写 API Key 提示条 -->
    <button
      v-if="agentStore.needsApiKey && !showConfig"
      type="button"
      class="px-3 py-1.5 bg-amber-500/10 border-b border-amber-500/30 text-amber-300 text-[11px] flex items-center justify-between hover:bg-amber-500/15 transition-colors text-left"
      @click="showConfig = true"
    >
      <span class="flex items-center gap-1.5">
        <AlertTriangle class="w-3.5 h-3.5 shrink-0" />
        <span>当前智能体尚未填写 API Key，点击配置</span>
      </span>
      <span class="underline">去填写</span>
    </button>

    <!-- 可展开的智能体参数配置抽屉 -->
    <div
      v-if="showConfig"
      class="px-3 py-2.5 border-b border-[#2b3445] bg-[#11161f] space-y-2 text-[11px] max-h-[320px] overflow-y-auto"
    >
      <div class="flex items-center justify-between">
        <span class="font-semibold text-sky-300">智能体参数配置（自动本地保存）</span>
        <div class="flex items-center gap-1.5">
          <button
            v-if="!agentStore.activeProfile.builtin"
            type="button"
            class="px-1.5 py-0.5 rounded text-rose-400 hover:bg-rose-500/15 transition-colors"
            @click="agentStore.deleteProfile(agentStore.activeProfile.id)"
          >
            删除
          </button>
          <button
            type="button"
            class="px-2 py-0.5 rounded bg-sky-500/20 border border-sky-500/40 text-sky-300 flex items-center gap-1 hover:bg-sky-500/30 transition-colors"
            @click="showConfig = false"
          >
            <Check class="w-3 h-3" />
            <span>完成</span>
          </button>
        </div>
      </div>

      <div v-if="agentStore.activeProfile.provider === 'mock'" class="text-[#8b949e] py-1">
        当前为内置离线规则引擎，无需配置模型地址与 API Key，可直接离线测试常用 3D 指令。
      </div>

      <template v-else>
        <label class="block space-y-1">
          <span class="text-[#8b949e]">智能体名称</span>
          <input
            type="text"
            :value="agentStore.activeProfile.name"
            class="w-full h-7 px-2 rounded bg-[#0d1117] border border-[#2b3445] focus:border-sky-500 focus:outline-none text-[#e6edf3]"
            @input="
              agentStore.updateActiveProfile({
                name: ($event.target as HTMLInputElement).value
              })
            "
          />
        </label>

        <label class="block space-y-1">
          <span class="text-[#8b949e]">Base URL（OpenAI 兼容地址）</span>
          <input
            type="text"
            :value="agentStore.activeProfile.baseUrl"
            placeholder="https://.../compatible-mode/v1"
            class="w-full h-7 px-2 rounded bg-[#0d1117] border border-[#2b3445] focus:border-sky-500 focus:outline-none text-[#e6edf3] font-mono text-[10px]"
            @input="
              agentStore.updateActiveProfile({
                baseUrl: ($event.target as HTMLInputElement).value
              })
            "
          />
        </label>

        <div class="grid grid-cols-3 gap-2">
          <label class="col-span-2 block space-y-1">
            <span class="text-[#8b949e]">Model 名称</span>
            <input
              type="text"
              :value="agentStore.activeProfile.modelName"
              placeholder="如 qwen4-35b-a3b / deepseek-chat"
              class="w-full h-7 px-2 rounded bg-[#0d1117] border border-[#2b3445] focus:border-sky-500 focus:outline-none text-[#e6edf3] font-mono text-[10px]"
              @input="
                agentStore.updateActiveProfile({
                  modelName: ($event.target as HTMLInputElement).value
                })
              "
            />
          </label>

          <label class="block space-y-1">
            <span class="text-[#8b949e]">Temperature</span>
            <input
              type="number"
              step="0.1"
              min="0"
              max="1.5"
              :value="agentStore.activeProfile.temperature"
              class="w-full h-7 px-2 rounded bg-[#0d1117] border border-[#2b3445] focus:border-sky-500 focus:outline-none text-[#e6edf3] font-mono text-[10px]"
              @input="
                agentStore.updateActiveProfile({
                  temperature: parseFloat(($event.target as HTMLInputElement).value) || 0.2
                })
              "
            />
          </label>
        </div>

        <label class="block space-y-1">
          <span class="text-[#8b949e]">
            API Key
            <span v-if="agentStore.activeProfile.provider === 'ollama'" class="opacity-70">
              （本地 Ollama 可留空）
            </span>
          </span>
          <div class="flex gap-1">
            <input
              :type="showApiKey ? 'text' : 'password'"
              :value="agentStore.activeProfile.apiKey"
              placeholder="sk-xxxx..."
              class="flex-1 min-w-0 h-7 px-2 rounded bg-[#0d1117] border border-[#2b3445] focus:border-sky-500 focus:outline-none text-[#e6edf3] font-mono text-[10px]"
              @input="
                agentStore.updateActiveProfile({
                  apiKey: ($event.target as HTMLInputElement).value
                })
              "
            />
            <button
              type="button"
              class="h-7 w-7 rounded bg-[#1c2330] border border-[#2b3445] text-[#8b949e] hover:text-[#e6edf3] flex items-center justify-center shrink-0"
              :title="showApiKey ? '隐藏 Key' : '显示 Key'"
              @click="showApiKey = !showApiKey"
            >
              <EyeOff v-if="showApiKey" class="w-3.5 h-3.5" />
              <Eye v-else class="w-3.5 h-3.5" />
            </button>
          </div>
        </label>

        <label class="block space-y-1">
          <span class="text-[#8b949e]">自定义系统提示词（可选，留空使用默认 LiDAR 助手人设）</span>
          <textarea
            rows="2"
            :value="agentStore.activeProfile.systemPrompt ?? ''"
            placeholder="例如：你是一名自动驾驶质检专家，重点关注漏检和偏航角异常..."
            class="w-full p-2 rounded bg-[#0d1117] border border-[#2b3445] focus:border-sky-500 focus:outline-none text-[#e6edf3] text-[11px] resize-none"
            @input="
              agentStore.updateActiveProfile({
                systemPrompt: ($event.target as HTMLTextAreaElement).value
              })
            "
          />
        </label>
      </template>
    </div>

    <!-- 聊天记录区 -->
    <div ref="scrollContainer" class="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
      <div
        v-for="msg in agentStore.messages"
        :key="msg.id"
        class="flex gap-2"
        :class="msg.role === 'user' ? 'flex-row-reverse' : 'flex-row'"
      >
        <div
          class="w-6 h-6 rounded-md shrink-0 flex items-center justify-center mt-0.5 border"
          :class="
            msg.role === 'user'
              ? 'bg-sky-500/20 border-sky-500/40 text-sky-300'
              : 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
          "
        >
          <User v-if="msg.role === 'user'" class="w-3.5 h-3.5" />
          <Bot v-else class="w-3.5 h-3.5" />
        </div>

        <div
          class="max-w-[84%] rounded-lg px-3 py-2 text-xs leading-relaxed border"
          :class="
            msg.role === 'user'
              ? 'bg-sky-500/15 border-sky-500/30 text-[#e6edf3]'
              : 'bg-[#1c2330] border-[#2b3445] text-[#e6edf3]'
          "
        >
          <p class="whitespace-pre-wrap break-words">
            {{ msg.content }}<span
              v-if="msg.isStreaming"
              class="inline-block w-1.5 h-3.5 ml-0.5 align-middle bg-sky-400 animate-pulse"
            />
          </p>

          <!-- Agent 执行的 ui_actions 标签 -->
          <div
            v-if="msg.actions && msg.actions.length > 0"
            class="mt-2 pt-2 border-t border-[#2b3445]/80 flex flex-wrap gap-1.5"
          >
            <span
              v-for="(action, idx) in msg.actions"
              :key="idx"
              class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-500/10 border border-sky-500/30 text-[10px] font-mono text-sky-300"
            >
              <Zap class="w-2.5 h-2.5 shrink-0" />
              <span>{{ formatUIActionTag(action) }}</span>
            </span>
          </div>
        </div>
      </div>

      <div v-if="agentStore.isLoading" class="flex items-center gap-2 text-xs text-[#8b949e] pl-8">
        <span class="w-2 h-2 rounded-full bg-sky-400 animate-pulse" />
        <span>{{ agentStore.activeProfile.name }} 正在思考并执行指令...</span>
      </div>
    </div>

    <!-- 快捷指令芯片 -->
    <div class="px-3 pt-2 pb-1.5 border-t border-[#2b3445] bg-[#131820]">
      <div class="text-[10px] text-[#8b949e] mb-1.5">快捷指令</div>
      <div class="flex flex-wrap gap-1.5">
        <button
          v-for="cmd in quickCommands"
          :key="cmd"
          type="button"
          class="px-2 py-1 rounded-md bg-[#1c2330] hover:bg-[#263042] border border-[#2b3445] hover:border-sky-500/40 text-[11px] text-[#c9d1d9] hover:text-sky-300 transition-colors"
          @click="handleSend(cmd)"
        >
          {{ cmd }}
        </button>
      </div>
    </div>

    <!-- 输入框 -->
    <form class="p-3 bg-[#131820] border-t border-[#2b3445]/70 flex gap-2" @submit.prevent="handleSend()">
      <input
        v-model="inputText"
        type="text"
        placeholder="输入指令，如：切换到俯视图并一键自动标注..."
        class="flex-1 min-w-0 h-9 px-3 rounded-md bg-[#0d1117] border border-[#2b3445] focus:border-sky-500 focus:outline-none text-xs text-[#e6edf3] placeholder-[#6e7681]"
      />
      <button
        type="submit"
        :disabled="agentStore.isLoading || !inputText.trim()"
        class="h-9 px-3 rounded-md bg-sky-500 hover:bg-sky-400 disabled:opacity-40 disabled:cursor-not-allowed text-slate-950 font-medium text-xs flex items-center gap-1 transition-colors"
      >
        <Send class="w-3.5 h-3.5" />
      </button>
    </form>
  </div>
</template>
