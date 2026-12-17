package com.lidar.detector.agent;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.lidar.detector.model.BoundingBox3D;
import dev.langchain4j.memory.ChatMemory;
import dev.langchain4j.memory.chat.MessageWindowChatMemory;
import dev.langchain4j.model.openai.OpenAiStreamingChatModel;
import dev.langchain4j.service.AiServices;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.io.IOException;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * 可插拔多智能体流式服务（基于 LangChain4j OpenAiStreamingChatModel）：
 * - 后端配置仅保留占位符默认值，运行期根据前端用户选择的智能体配置（baseUrl / apiKey / modelName / systemPrompt）
 *   动态构建并缓存对应的流式模型实例，支持通义千问、DeepSeek、OpenAI、本地 Ollama 等任意兼容模型热切换。
 */
@Service
public class LidarAgentService {

    private static final Logger log = LoggerFactory.getLogger(LidarAgentService.class);

    private static final String DEFAULT_SYSTEM_PROMPT = """
            你是 LiDAR Agent Studio（激光雷达 3D 点云检视与标注桌面工具）的智能助手。
            坐标系约定：Z-up 右手坐标系（X 向前，Y 向左，Z 向上，单位为米；偏航角 yaw 为绕 Z 轴弧度）。

            你的职责：
            1. 准确理解用户的自然语言指令，并优先调用工具（Tools）来操控 3D 视口、点云渲染和 3D 标注框。
            2. 如果用户的一句话包含多个操作（例如“切到俯视图、按高度着色并聚焦到 1 号车”），请连续调用对应的多个工具。
            3. 调用涉及 boxId 的工具时，请严格从当前场景上下文提供的 boxes 列表中匹配真实存在的 id（例如 car-1、ped-3）。
            4. 工具调用完成后，用简洁、专业、自然的中文向用户汇报你执行了哪些操作。
            5. 如果用户只是询问当前场景信息（例如有多少个点、有几辆车），无需调用工具，直接根据上下文回答即可。
            """;

    @Value("${agent.base-url:}")
    private String defaultBaseUrl;

    @Value("${agent.api-key:}")
    private String defaultApiKey;

    @Value("${agent.model-name:}")
    private String defaultModelName;

    @Value("${agent.temperature:0.2}")
    private double defaultTemperature;

    private final ObjectMapper objectMapper;
    private final Map<String, ChatMemory> sessionMemories = new ConcurrentHashMap<>();
    private final Map<String, OpenAiStreamingChatModel> modelCache = new ConcurrentHashMap<>();

    public LidarAgentService(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
    }

    public SseEmitter streamChat(AgentChatRequest request) {
        SseEmitter emitter = new SseEmitter(120_000L);
        Object sendLock = new Object();
        AtomicBoolean closed = new AtomicBoolean(false);

        emitter.onCompletion(() -> closed.set(true));
        emitter.onTimeout(() -> {
            closed.set(true);
            emitter.complete();
        });
        emitter.onError(e -> closed.set(true));

        AgentChatRequest.AgentConfig cfg = request.config();
        String baseUrl = firstNonBlank(cfg != null ? cfg.baseUrl() : null, defaultBaseUrl);
        String apiKey = firstNonBlank(cfg != null ? cfg.apiKey() : null, defaultApiKey);
        String modelName = firstNonBlank(cfg != null ? cfg.modelName() : null, defaultModelName);
        double temperature = (cfg != null && cfg.temperature() != null) ? cfg.temperature() : defaultTemperature;
        String provider = (cfg != null && cfg.provider() != null) ? cfg.provider().trim().toLowerCase() : "custom";
        String systemPrompt = firstNonBlank(cfg != null ? cfg.systemPrompt() : null, DEFAULT_SYSTEM_PROMPT);

        // 本地 Ollama 允许不填 API Key，给 LangChain4j 一个占位字符串即可
        boolean isLocalOllama = "ollama".equals(provider)
                || (baseUrl != null && (baseUrl.contains("127.0.0.1:11434") || baseUrl.contains("localhost:11434")));
        if (isLocalOllama && (apiKey == null || apiKey.isBlank())) {
            apiKey = "ollama";
        }

        if (baseUrl == null || baseUrl.isBlank() || modelName == null || modelName.isBlank()) {
            sendEvent(emitter, sendLock, closed, "error", Map.of(
                    "message", "请先在右侧「智能体配置」中填写 Base URL 和 Model 名称"
            ));
            safeComplete(emitter, sendLock, closed);
            return emitter;
        }
        if (apiKey == null || apiKey.isBlank()) {
            sendEvent(emitter, sendLock, closed, "error", Map.of(
                    "message", "当前智能体未填写 API Key，请点击右上角 ⚙ 配置按钮输入后再试"
            ));
            safeComplete(emitter, sendLock, closed);
            return emitter;
        }

        OpenAiStreamingChatModel streamingModel = getOrCreateModel(baseUrl, apiKey, modelName, temperature);

        // 会话记忆按 sessionId + 智能体 ID 隔离，切换智能体不串上下文
        String agentId = (cfg != null && cfg.id() != null && !cfg.id().isBlank()) ? cfg.id() : "default";
        String sessionId = (request.sessionId() == null || request.sessionId().isBlank())
                ? "default"
                : request.sessionId();
        String memoryKey = sessionId + "::" + agentId;

        List<BoundingBox3D> boxes = request.scene() != null && request.scene().boxes() != null
                ? request.scene().boxes()
                : List.of();

        ViewportTools tools = new ViewportTools(
                action -> sendEvent(emitter, sendLock, closed, "action", action),
                boxes
        );

        LidarStreamingAssistant assistant = AiServices.builder(LidarStreamingAssistant.class)
                .streamingChatLanguageModel(streamingModel)
                .systemMessageProvider(id -> systemPrompt)
                .chatMemoryProvider(id -> sessionMemories.computeIfAbsent(
                        String.valueOf(id),
                        k -> MessageWindowChatMemory.withMaxMessages(12)
                ))
                .tools(tools)
                .build();

        String enrichedPrompt = buildUserMessageWithContext(request);

        assistant.chat(memoryKey, enrichedPrompt)
                .onNext(token -> sendEvent(emitter, sendLock, closed, "token", Map.of("text", token)))
                .onComplete(response -> {
                    sendEvent(emitter, sendLock, closed, "done", Map.of("finish", true));
                    safeComplete(emitter, sendLock, closed);
                })
                .onError(err -> {
                    log.error("智能体流式调用失败 (model={}, baseUrl={})", modelName, baseUrl, err);
                    sendEvent(emitter, sendLock, closed, "error", Map.of(
                            "message", err.getMessage() != null ? err.getMessage() : "大模型调用异常"
                    ));
                    safeComplete(emitter, sendLock, closed);
                })
                .start();

        return emitter;
    }

    private OpenAiStreamingChatModel getOrCreateModel(
            String baseUrl,
            String apiKey,
            String modelName,
            double temperature
    ) {
        String cacheKey = baseUrl + "|" + apiKey.hashCode() + "|" + modelName + "|" + temperature;
        return modelCache.computeIfAbsent(cacheKey, k -> {
            log.info("动态加载智能体流式模型: model={}, baseUrl={}", modelName, baseUrl);
            return OpenAiStreamingChatModel.builder()
                    .baseUrl(baseUrl)
                    .apiKey(apiKey)
                    .modelName(modelName)
                    .temperature(temperature)
                    .timeout(Duration.ofSeconds(60))
                    .build();
        });
    }

    private static String firstNonBlank(String primary, String fallback) {
        if (primary != null && !primary.isBlank()) {
            return primary.trim();
        }
        if (fallback != null && !fallback.isBlank()) {
            return fallback.trim();
        }
        return null;
    }

    private String buildUserMessageWithContext(AgentChatRequest req) {
        if (req.scene() == null) {
            return req.prompt();
        }
        AgentChatRequest.SceneContext s = req.scene();
        StringBuilder sb = new StringBuilder();
        sb.append("[当前 3D 场景状态]\n");
        sb.append("- 文件: ").append(s.fileName()).append("\n");
        sb.append("- 点云数量: ").append(s.pointCount()).append("\n");
        sb.append("- 着色模式: ").append(s.colorMode()).append(" | 视角: ").append(s.cameraView());
        if (s.pointSize() != null) {
            sb.append(" | 点大小: ").append(s.pointSize());
        }
        sb.append("\n- 当前选中框: ").append(s.selectedBoxId() != null ? s.selectedBoxId() : "无").append("\n");
        sb.append("- 标注框列表: ");
        if (s.boxes() == null || s.boxes().isEmpty()) {
            sb.append("无\n");
        } else {
            sb.append("\n");
            for (BoundingBox3D b : s.boxes()) {
                sb.append(String.format(
                        "  * id=%s, label=%s, center=[%.2f, %.2f, %.2f], size=[%.2f, %.2f, %.2f], yaw=%.2f, visible=%s%n",
                        b.id(), b.label(),
                        b.center()[0], b.center()[1], b.center()[2],
                        b.size()[0], b.size()[1], b.size()[2],
                        b.yaw(), b.visible()
                ));
            }
        }
        sb.append("\n[用户指令]\n").append(req.prompt());
        return sb.toString();
    }

    private void sendEvent(SseEmitter emitter, Object lock, AtomicBoolean closed, String eventName, Object payload) {
        if (closed.get()) return;
        synchronized (lock) {
            if (closed.get()) return;
            try {
                String json = objectMapper.writeValueAsString(payload);
                emitter.send(SseEmitter.event().name(eventName).data(json));
            } catch (IOException e) {
                closed.set(true);
            }
        }
    }

    private void safeComplete(SseEmitter emitter, Object lock, AtomicBoolean closed) {
        synchronized (lock) {
            if (closed.compareAndSet(false, true)) {
                emitter.complete();
            }
        }
    }
}
