package com.lidar.detector.agent;

import com.lidar.detector.model.BoundingBox3D;

import java.util.List;

public record AgentChatRequest(
        String sessionId,
        String prompt,
        AgentConfig config,
        SceneContext scene
) {
    /**
     * 前端动态传入的可插拔智能体模型配置（OpenAI 兼容协议）
     */
    public record AgentConfig(
            String id,
            String name,
            String provider,
            String baseUrl,
            String apiKey,
            String modelName,
            Double temperature,
            String systemPrompt
    ) {
    }

    public record SceneContext(
            String fileName,
            int pointCount,
            String colorMode,
            String cameraView,
            Float pointSize,
            String selectedBoxId,
            List<BoundingBox3D> boxes
    ) {
    }
}
