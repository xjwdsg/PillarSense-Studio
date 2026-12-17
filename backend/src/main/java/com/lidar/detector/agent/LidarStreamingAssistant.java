package com.lidar.detector.agent;

import dev.langchain4j.service.MemoryId;
import dev.langchain4j.service.TokenStream;
import dev.langchain4j.service.UserMessage;

public interface LidarStreamingAssistant {

    TokenStream chat(@MemoryId String sessionId, @UserMessage String userMessage);
}
