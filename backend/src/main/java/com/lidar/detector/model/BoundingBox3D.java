package com.lidar.detector.model;

/**
 * 与前端 src/types/lidar.ts 中 BoundingBox3D 一一对应的 3D 标注框 DTO
 */
public record BoundingBox3D(
        String id,
        String label,
        float[] center,
        float[] size,
        float yaw,
        boolean visible,
        float score
) {
}
