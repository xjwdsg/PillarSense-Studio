package com.lidar.detector.service;

import ai.onnxruntime.OnnxTensor;
import ai.onnxruntime.OrtEnvironment;
import ai.onnxruntime.OrtException;
import ai.onnxruntime.OrtSession;
import com.lidar.detector.model.BoundingBox3D;
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.Resource;
import org.springframework.core.io.ResourceLoader;
import org.springframework.stereotype.Service;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.FloatBuffer;
import java.nio.IntBuffer;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * 3D 点云一键自动标注服务：
 * - 加载 classpath:/pointpillar_ort.onnx（OpenPCDet KITTI 3-class PointPillars）进行真实 ONNX Runtime 推理；
 * - 输入节点：voxels [10000,32,10]、voxel_idxs [10000,4]、voxel_num [1]
 * - 输出节点：cls_preds [1,248,216,18]、box_preds [1,248,216,42]、dir_cls_preds [1,248,216,12]
 * - 若未找到模型文件或 ONNX 无检出时，自动兜底纯 Java 点云聚类检测。
 */
@Service
public class PointCloudDetectorService {

    private static final Logger log = LoggerFactory.getLogger(PointCloudDetectorService.class);

    // OpenPCDet KITTI PointPillars 标准网格与超参
    private static final float X_MIN = 0.0f;
    private static final float X_MAX = 69.12f;
    private static final float Y_MIN = -39.68f;
    private static final float Y_MAX = 39.68f;
    private static final float Z_MIN = -3.0f;
    private static final float Z_MAX = 1.0f;
    private static final float VOXEL_X = 0.16f;
    private static final float VOXEL_Y = 0.16f;
    private static final float VOXEL_Z = 4.0f;

    private static final int GRID_X = 432; // (69.12 - 0) / 0.16
    private static final int GRID_Y = 496; // (39.68 - -39.68) / 0.16
    private static final int FEAT_X = 216; // GRID_X / 2
    private static final int FEAT_Y = 248; // GRID_Y / 2

    private static final int MAX_PILLARS = 10000;
    private static final int MAX_POINTS_PER_PILLAR = 32;
    private static final int NUM_FEATURES = 10;

    // 3 类 × 2 朝向 = 6 个 Anchor
    private static final String[] CLASS_NAMES = {"Car", "Pedestrian", "Cyclist"};
    private static final float[][] ANCHOR_SIZES = {
            {3.9f, 1.6f, 1.56f},   // Car
            {0.8f, 0.6f, 1.73f},   // Pedestrian
            {1.76f, 0.6f, 1.73f}   // Cyclist
    };
    private static final float[] ANCHOR_Z_CENTERS = {
            -1.0f,   // Car: -1.78 + 1.56/2
            0.265f,  // Pedestrian: -0.6 + 1.73/2
            0.265f   // Cyclist: -0.6 + 1.73/2
    };
    private static final float[] ANCHOR_ROTS = {0.0f, (float) (Math.PI / 2.0)};
    private static final float DIR_OFFSET = 0.78539f;
    private static final float NMS_IOU_THRESHOLD = 0.25f;

    private final ResourceLoader resourceLoader;

    @Value("${detector.onnx-path:classpath:/pointpillar_ort.onnx}")
    private String onnxModelPath;

    @Value("${detector.score-threshold:0.98f}")
    private float scoreThreshold;

    private OrtEnvironment ortEnv;
    private OrtSession ortSession;

    public PointCloudDetectorService(ResourceLoader resourceLoader) {
        this.resourceLoader = resourceLoader;
    }

    @PostConstruct
    public void init() {
        try {
            byte[] modelBytes = loadModelBytes(onnxModelPath);
            if (modelBytes == null) {
                log.warn("未检测到 ONNX 模型文件 ({})，已自动启用内置纯 Java 点云聚类检测模式", onnxModelPath);
                return;
            }
            ortEnv = OrtEnvironment.getEnvironment();
            OrtSession.SessionOptions options = new OrtSession.SessionOptions();
            options.setOptimizationLevel(OrtSession.SessionOptions.OptLevel.ALL_OPT);
            ortSession = ortEnv.createSession(modelBytes, options);
            log.info("ONNX Runtime 模型加载成功: {} ({} KB)", onnxModelPath, modelBytes.length / 1024);
            ortSession.getInputInfo().forEach((name, info) ->
                    log.info("  -> 输入节点 [{}]: {}", name, info.getInfo()));
            ortSession.getOutputInfo().forEach((name, info) ->
                    log.info("  <- 输出节点 [{}]: {}", name, info.getInfo()));
        } catch (OrtException | IOException e) {
            log.error("ONNX 模型初始化失败，将回退到内置聚类检测模式: {}", e.getMessage());
            ortSession = null;
        }
    }

    /** 同时支持 classpath: 资源路径与本地文件系统路径，打包为 fat JAR 后也可正常读取 */
    private byte[] loadModelBytes(String location) throws IOException {
        if (location == null || location.isBlank()) {
            return null;
        }
        if (location.startsWith("classpath:") || location.startsWith("file:")) {
            Resource resource = resourceLoader.getResource(location);
            return resource.exists() ? resource.getContentAsByteArray() : null;
        }
        Path filePath = Path.of(location);
        return Files.exists(filePath) ? Files.readAllBytes(filePath) : null;
    }

    @PreDestroy
    public void destroy() {
        try {
            if (ortSession != null) ortSession.close();
            if (ortEnv != null) ortEnv.close();
        } catch (Exception ignored) {
        }
    }

    /**
     * 解析 Float32 二进制点云流并执行 3D 目标检测
     */
    public List<BoundingBox3D> detect(byte[] rawFloat32Bytes) {
        if (rawFloat32Bytes == null || rawFloat32Bytes.length < 16) {
            return List.of();
        }

        FloatBuffer fb = ByteBuffer.wrap(rawFloat32Bytes)
                .order(ByteOrder.LITTLE_ENDIAN)
                .asFloatBuffer();
        int pointCount = fb.remaining() / 4;
        float[] points = new float[pointCount * 4];
        fb.get(points);

        long startMs = System.currentTimeMillis();
        List<BoundingBox3D> boxes;
        String mode;

        if (ortSession != null) {
            boxes = runOnnxPointPillars(points, pointCount);
            mode = "ONNX-PointPillars";
            if (boxes.isEmpty()) {
                log.info("ONNX 模型在当前点云上未检出高于阈值 ({}) 的目标，尝试内置聚类兜底", scoreThreshold);
                boxes = runGeometricClusterFallback(points, pointCount);
                mode = "ONNX-Empty->Cluster-Fallback";
            }
        } else {
            boxes = runGeometricClusterFallback(points, pointCount);
            mode = "Java-Cluster-Fallback";
        }

        log.info("点云检测完成: 输入 {} 点 -> 检出 {} 个 3D 框 (耗时 {} ms, 模式: {})",
                pointCount, boxes.size(), System.currentTimeMillis() - startMs, mode);
        return boxes;
    }

    /**
     * 对齐 pointpillar_ort.onnx 的真实 ONNX Runtime 推理：
     * 输入：voxels [10000,32,10], voxel_idxs [10000,4], voxel_num [1]
     * 输出：cls_preds [1,248,216,18], box_preds [1,248,216,42], dir_cls_preds [1,248,216,12]
     */
    private List<BoundingBox3D> runOnnxPointPillars(float[] points, int pointCount) {
        // 自动适配地面高度：KITTI 点云地面约在 z=-1.73m；若输入点云地面在 z≈0（如演示场景），自动平移到 KITTI 雷达坐标系推理后再还原
        float zShift = estimateKittiZShift(points, pointCount);
        // 自动适配反射率量纲：KITTI 为 [0, 1]，部分 PCD（如 SUSTech/速腾/禾赛）为 [0, 255]
        float intensityScale = estimateIntensityScale(points, pointCount);

        Map<Long, List<Integer>> pillarBuckets = new HashMap<>(4096);
        for (int i = 0; i < pointCount; i++) {
            float x = points[i * 4];
            float y = points[i * 4 + 1];
            float z = points[i * 4 + 2] + zShift;
            if (x < X_MIN || x >= X_MAX || y < Y_MIN || y >= Y_MAX || z < Z_MIN || z >= Z_MAX) {
                continue;
            }
            int gx = (int) ((x - X_MIN) / VOXEL_X);
            int gy = (int) ((y - Y_MIN) / VOXEL_Y);
            if (gx < 0 || gx >= GRID_X || gy < 0 || gy >= GRID_Y) continue;

            long key = ((long) gy << 32) | (gx & 0xffffffffL);
            List<Integer> bucket = pillarBuckets.computeIfAbsent(key, k -> new ArrayList<>(8));
            if (bucket.size() < MAX_POINTS_PER_PILLAR) {
                bucket.add(i);
            }
        }

        int numPillars = Math.min(pillarBuckets.size(), MAX_PILLARS);
        if (numPillars == 0) {
            return List.of();
        }

        // 若非空 Pillar 超过 MAX_PILLARS，优先保留点数更密集的 Pillar，避免 HashMap 无序截断丢弃目标点云
        List<Map.Entry<Long, List<Integer>>> pillarEntries = new ArrayList<>(pillarBuckets.entrySet());
        if (pillarEntries.size() > MAX_PILLARS) {
            pillarEntries.sort((a, b) -> Integer.compare(b.getValue().size(), a.getValue().size()));
        }

        // 展平构造三大输入张量，避免高维数组频繁装箱开销
        float[] voxelsFlat = new float[MAX_PILLARS * MAX_POINTS_PER_PILLAR * NUM_FEATURES];
        int[] voxelIdxsFlat = new int[MAX_PILLARS * 4];
        int[] voxelNumArr = new int[]{numPillars};

        float centerZ = Z_MIN + 0.5f * VOXEL_Z;
        int pIdx = 0;

        for (int idx = 0; idx < numPillars; idx++) {
            Map.Entry<Long, List<Integer>> entry = pillarEntries.get(idx);
            long key = entry.getKey();
            int gx = (int) key;
            int gy = (int) (key >> 32);
            float centerX = X_MIN + (gx + 0.5f) * VOXEL_X;
            float centerY = Y_MIN + (gy + 0.5f) * VOXEL_Y;

            // voxel_idxs: [batch_idx=0, z_idx=0, y_idx, x_idx]
            voxelIdxsFlat[pIdx * 4] = 0;
            voxelIdxsFlat[pIdx * 4 + 1] = 0;
            voxelIdxsFlat[pIdx * 4 + 2] = gy;
            voxelIdxsFlat[pIdx * 4 + 3] = gx;

            List<Integer> idxs = entry.getValue();
            int n = idxs.size();
            float meanX = 0, meanY = 0, meanZ = 0;
            for (int pt : idxs) {
                meanX += points[pt * 4];
                meanY += points[pt * 4 + 1];
                meanZ += points[pt * 4 + 2] + zShift;
            }
            meanX /= n;
            meanY /= n;
            meanZ /= n;

            int pillarOffset = pIdx * MAX_POINTS_PER_PILLAR * NUM_FEATURES;
            for (int j = 0; j < n; j++) {
                int pt = idxs.get(j);
                float x = points[pt * 4];
                float y = points[pt * 4 + 1];
                float z = points[pt * 4 + 2] + zShift;
                float intensity = Math.max(0.0f, Math.min(1.0f, points[pt * 4 + 3] * intensityScale));

                int off = pillarOffset + j * NUM_FEATURES;
                voxelsFlat[off] = x;
                voxelsFlat[off + 1] = y;
                voxelsFlat[off + 2] = z;
                voxelsFlat[off + 3] = intensity;
                voxelsFlat[off + 4] = x - meanX;
                voxelsFlat[off + 5] = y - meanY;
                voxelsFlat[off + 6] = z - meanZ;
                voxelsFlat[off + 7] = x - centerX;
                voxelsFlat[off + 8] = y - centerY;
                voxelsFlat[off + 9] = z - centerZ;
            }
            pIdx++;
        }

        try (OnnxTensor voxelsTensor = OnnxTensor.createTensor(
                ortEnv, FloatBuffer.wrap(voxelsFlat), new long[]{MAX_PILLARS, MAX_POINTS_PER_PILLAR, NUM_FEATURES});
             OnnxTensor idxsTensor = OnnxTensor.createTensor(
                     ortEnv, IntBuffer.wrap(voxelIdxsFlat), new long[]{MAX_PILLARS, 4});
             OnnxTensor numTensor = OnnxTensor.createTensor(
                     ortEnv, IntBuffer.wrap(voxelNumArr), new long[]{1});
             OrtSession.Result result = ortSession.run(Map.of(
                     "voxels", voxelsTensor,
                     "voxel_idxs", idxsTensor,
                     "voxel_num", numTensor
             ))) {

            FloatBuffer clsBuf = ((OnnxTensor) result.get("cls_preds").orElseThrow()).getFloatBuffer();
            FloatBuffer boxBuf = ((OnnxTensor) result.get("box_preds").orElseThrow()).getFloatBuffer();
            FloatBuffer dirBuf = ((OnnxTensor) result.get("dir_cls_preds").orElseThrow()).getFloatBuffer();

            return decodeOpenPCDetOutputs(clsBuf, boxBuf, dirBuf, zShift);
        } catch (Exception e) {
            log.error("ONNX PointPillars 推理异常: {}", e.getMessage());
            return List.of();
        }
    }

    /** 采样估计地面 Z 高度，兼容 KITTI (z≈-1.73) 与地面在 z≈0 的通用点云 */
    private float estimateKittiZShift(float[] points, int pointCount) {
        int step = Math.max(1, pointCount / 500);
        List<Float> zs = new ArrayList<>(512);
        for (int i = 0; i < pointCount; i += step) {
            zs.add(points[i * 4 + 2]);
        }
        zs.sort(Float::compareTo);
        float p15 = zs.get(Math.min(zs.size() - 1, (int) (zs.size() * 0.15f)));
        return p15 > -0.6f ? -1.73f : 0.0f;
    }

    /** 检测反射率量纲：若存在 >1.5 的值（如 0~255），自动归一化到 KITTI 标准的 [0, 1] */
    private float estimateIntensityScale(float[] points, int pointCount) {
        int step = Math.max(1, pointCount / 500);
        float maxI = 0.0f;
        for (int i = 0; i < pointCount; i += step) {
            float inten = points[i * 4 + 3];
            if (inten > maxI) maxI = inten;
        }
        if (maxI > 255.0f) return 1.0f / maxI;
        return maxI > 1.5f ? (1.0f / 255.0f) : 1.0f;
    }

    /**
     * 解码 OpenPCDet PointPillars 输出特征图 [1, 248, 216, C] + BEV NMS 去重
     */
    private List<BoundingBox3D> decodeOpenPCDetOutputs(
            FloatBuffer clsBuf, FloatBuffer boxBuf, FloatBuffer dirBuf, float zShift) {

        float strideX = (X_MAX - X_MIN) / FEAT_X; // 0.32m
        float strideY = (Y_MAX - Y_MIN) / FEAT_Y; // 0.32m
        List<RawCandidate> candidates = new ArrayList<>();

        for (int fy = 0; fy < FEAT_Y; fy++) {
            float ya = Y_MIN + (fy + 0.5f) * strideY;
            for (int fx = 0; fx < FEAT_X; fx++) {
                float xa = X_MIN + (fx + 0.5f) * strideX;
                int cellIdx = fy * FEAT_X + fx;
                int clsBase = cellIdx * 18;
                int boxBase = cellIdx * 42;
                int dirBase = cellIdx * 12;

                // 6 个 anchor: 3 类 × 2 角度
                for (int a = 0; a < 6; a++) {
                    // 找出该 anchor 最高置信度类别
                    int bestCls = 0;
                    float bestScore = -1.0f;
                    for (int c = 0; c < 3; c++) {
                        float logit = clsBuf.get(clsBase + a * 3 + c);
                        float prob = 1.0f / (1.0f + (float) Math.exp(-logit));
                        if (prob > bestScore) {
                            bestScore = prob;
                            bestCls = c;
                        }
                    }
                    if (bestScore < scoreThreshold) continue;

                    int anchorCls = a / 2;
                    int rotIdx = a % 2;
                    float la = ANCHOR_SIZES[anchorCls][0];
                    float wa = ANCHOR_SIZES[anchorCls][1];
                    float ha = ANCHOR_SIZES[anchorCls][2];
                    float za = ANCHOR_Z_CENTERS[anchorCls];
                    float ra = ANCHOR_ROTS[rotIdx];
                    float diag = (float) Math.hypot(la, wa);

                    int bOff = boxBase + a * 7;
                    float dx = boxBuf.get(bOff);
                    float dy = boxBuf.get(bOff + 1);
                    float dz = boxBuf.get(bOff + 2);
                    float dl = boxBuf.get(bOff + 3);
                    float dw = boxBuf.get(bOff + 4);
                    float dh = boxBuf.get(bOff + 5);
                    float dr = boxBuf.get(bOff + 6);

                    float cx = xa + dx * diag;
                    float cy = ya + dy * diag;
                    float cz = za + dz * ha - zShift; // 还原到原始点云坐标系
                    float l = la * (float) Math.exp(Math.max(-3.0f, Math.min(3.0f, dl)));
                    float w = wa * (float) Math.exp(Math.max(-3.0f, Math.min(3.0f, dw)));
                    float h = ha * (float) Math.exp(Math.max(-3.0f, Math.min(3.0f, dh)));
                    float yaw = ra + dr;

                    // 方向分类器修正 180° 朝向歧义
                    int dirLabel = dirBuf.get(dirBase + a * 2 + 1) > dirBuf.get(dirBase + a * 2) ? 1 : 0;
                    double period = Math.PI;
                    double val = yaw - DIR_OFFSET;
                    val = ((val % period) + period) % period;
                    double finalYaw = val + DIR_OFFSET + dirLabel * period;
                    while (finalYaw > Math.PI) finalYaw -= 2.0 * Math.PI;
                    while (finalYaw < -Math.PI) finalYaw += 2.0 * Math.PI;

                    candidates.add(new RawCandidate(
                            CLASS_NAMES[bestCls], cx, cy, cz, l, w, h, (float) finalYaw, bestScore
                    ));
                }
            }
        }

        // 按置信度降序做 BEV NMS 去重
        candidates.sort((a, b) -> Float.compare(b.score, a.score));
        List<RawCandidate> kept = new ArrayList<>();
        for (RawCandidate cand : candidates) {
            boolean suppressed = false;
            for (RawCandidate k : kept) {
                if (computeBevIoU(cand, k) > NMS_IOU_THRESHOLD) {
                    suppressed = true;
                    break;
                }
            }
            if (!suppressed) {
                kept.add(cand);
                if (kept.size() >= 64) break;
            }
        }

        List<BoundingBox3D> boxes = new ArrayList<>(kept.size());
        for (int i = 0; i < kept.size(); i++) {
            RawCandidate c = kept.get(i);
            String prefix = c.label.equals("Pedestrian") ? "ped" : (c.label.equals("Cyclist") ? "cyc" : "car");
            boxes.add(new BoundingBox3D(
                    "onnx-" + prefix + "-" + (i + 1),
                    c.label,
                    new float[]{round2(c.cx), round2(c.cy), round2(c.cz)},
                    new float[]{round2(c.l), round2(c.w), round2(c.h)},
                    round3(c.yaw),
                    true,
                    round2(c.score)
            ));
        }
        return boxes;
    }

    /** 快速 BEV 外接矩形近似 IoU（用于 NMS 去重） */
    private float computeBevIoU(RawCandidate a, RawCandidate b) {
        float ax1 = a.cx - a.l * 0.5f, ax2 = a.cx + a.l * 0.5f;
        float ay1 = a.cy - a.w * 0.5f, ay2 = a.cy + a.w * 0.5f;
        float bx1 = b.cx - b.l * 0.5f, bx2 = b.cx + b.l * 0.5f;
        float by1 = b.cy - b.w * 0.5f, by2 = b.cy + b.w * 0.5f;

        float interW = Math.max(0.0f, Math.min(ax2, bx2) - Math.max(ax1, bx1));
        float interH = Math.max(0.0f, Math.min(ay2, by2) - Math.max(ay1, by1));
        float interArea = interW * interH;
        float unionArea = a.l * a.w + b.l * b.w - interArea;
        return unionArea > 1e-5f ? interArea / unionArea : 0.0f;
    }

    private record RawCandidate(
            String label, float cx, float cy, float cz, float l, float w, float h, float yaw, float score
    ) {}

    /**
     * 内置纯 Java 3D 点云聚类检测（无模型或空检出兜底引擎）
     */
    private List<BoundingBox3D> runGeometricClusterFallback(float[] points, int pointCount) {
        final float cellSize = 0.45f;
        Map<Long, List<Integer>> grid = new HashMap<>(1024);

        for (int i = 0; i < pointCount; i++) {
            float x = points[i * 4];
            float y = points[i * 4 + 1];
            float z = points[i * 4 + 2];
            if (z < 0.28f || z > 3.2f) continue;
            if (x < -25.0f || x > 55.0f || Math.abs(y) > 6.8f) continue;

            int gx = (int) Math.floor(x / cellSize);
            int gy = (int) Math.floor(y / cellSize);
            long key = packCell(gx, gy);
            grid.computeIfAbsent(key, k -> new ArrayList<>()).add(i);
        }

        Map<Long, Boolean> visited = new HashMap<>(grid.size());
        List<BoundingBox3D> detected = new ArrayList<>();
        int carCount = 0;
        int pedCount = 0;

        for (Long startKey : grid.keySet()) {
            if (Boolean.TRUE.equals(visited.get(startKey))) continue;

            ArrayDeque<Long> queue = new ArrayDeque<>();
            List<Integer> clusterPoints = new ArrayList<>();
            queue.add(startKey);
            visited.put(startKey, true);

            while (!queue.isEmpty()) {
                long cur = queue.poll();
                clusterPoints.addAll(grid.get(cur));
                int cx = (int) (cur >> 32);
                int cy = (int) cur;

                for (int dx = -1; dx <= 1; dx++) {
                    for (int dy = -1; dy <= 1; dy++) {
                        if (dx == 0 && dy == 0) continue;
                        long nb = packCell(cx + dx, cy + dy);
                        if (grid.containsKey(nb) && !Boolean.TRUE.equals(visited.get(nb))) {
                            visited.put(nb, true);
                            queue.add(nb);
                        }
                    }
                }
            }

            if (clusterPoints.size() < 40) continue;

            BoundingBox3D box = fitClusterBox(points, clusterPoints, ++carCount, ++pedCount);
            if (box != null) {
                detected.add(box);
            }
        }

        detected.sort(Comparator.comparingDouble(b -> Math.hypot(b.center()[0], b.center()[1])));
        List<BoundingBox3D> normalized = new ArrayList<>(detected.size());
        for (int i = 0; i < detected.size(); i++) {
            BoundingBox3D b = detected.get(i);
            String prefix = "Pedestrian".equals(b.label()) ? "ped" : "car";
            normalized.add(new BoundingBox3D(
                    "ai-" + prefix + "-" + (i + 1),
                    b.label(),
                    b.center(),
                    b.size(),
                    b.yaw(),
                    true,
                    b.score()
            ));
        }
        return normalized;
    }

    private BoundingBox3D fitClusterBox(float[] points, List<Integer> cluster, int carSeq, int pedSeq) {
        float meanX = 0, meanY = 0;
        float minZ = Float.POSITIVE_INFINITY, maxZ = Float.NEGATIVE_INFINITY;
        for (int idx : cluster) {
            float x = points[idx * 4];
            float y = points[idx * 4 + 1];
            float z = points[idx * 4 + 2];
            meanX += x;
            meanY += y;
            if (z < minZ) minZ = z;
            if (z > maxZ) maxZ = z;
        }
        int n = cluster.size();
        meanX /= n;
        meanY /= n;

        double cxx = 0, cxy = 0, cyy = 0;
        for (int idx : cluster) {
            double dx = points[idx * 4] - meanX;
            double dy = points[idx * 4 + 1] - meanY;
            cxx += dx * dx;
            cxy += dx * dy;
            cyy += dy * dy;
        }
        double yaw = 0.5 * Math.atan2(2.0 * cxy, cxx - cyy);
        double cos = Math.cos(yaw);
        double sin = Math.sin(yaw);

        double minU = Double.POSITIVE_INFINITY, maxU = Double.NEGATIVE_INFINITY;
        double minV = Double.POSITIVE_INFINITY, maxV = Double.NEGATIVE_INFINITY;
        for (int idx : cluster) {
            double dx = points[idx * 4] - meanX;
            double dy = points[idx * 4 + 1] - meanY;
            double u = dx * cos + dy * sin;
            double v = -dx * sin + dy * cos;
            if (u < minU) minU = u;
            if (u > maxU) maxU = u;
            if (v < minV) minV = v;
            if (v > maxV) maxV = v;
        }

        float length = (float) (maxU - minU);
        float width = (float) (maxV - minV);
        float bottomZ = Math.max(0.0f, minZ - 0.24f);
        float height = maxZ - bottomZ;

        double localCenterU = 0.5 * (minU + maxU);
        double localCenterV = 0.5 * (minV + maxV);
        float centerX = (float) (meanX + localCenterU * cos - localCenterV * sin);
        float centerY = (float) (meanY + localCenterU * sin + localCenterV * cos);
        float centerZ = bottomZ + height * 0.5f;

        String label;
        float score;
        if (length >= 2.2f && length <= 6.2f && width >= 1.2f && width <= 2.6f && height >= 1.0f && height <= 2.5f) {
            label = "Car";
            score = Math.min(0.98f, 0.80f + Math.min(n, 2000) / 12000.0f);
        } else if (length > 6.2f && length <= 14.0f && width >= 1.8f && height >= 2.0f) {
            label = "Truck";
            score = 0.88f;
        } else if (length >= 0.3f && length <= 1.3f && width >= 0.3f && width <= 1.2f && height >= 1.1f && height <= 2.2f) {
            label = "Pedestrian";
            score = Math.min(0.94f, 0.78f + Math.min(n, 600) / 4000.0f);
        } else {
            return null;
        }

        return new BoundingBox3D(
                ("Car".equals(label) ? "car-" + carSeq : "ped-" + pedSeq),
                label,
                new float[]{round2(centerX), round2(centerY), round2(centerZ)},
                new float[]{round2(length), round2(width), round2(height)},
                round3((float) yaw),
                true,
                round2(score)
        );
    }

    private static long packCell(int gx, int gy) {
        return ((long) gx << 32) | (gy & 0xffffffffL);
    }

    private static float round2(float v) {
        return Math.round(v * 100.0f) / 100.0f;
    }

    private static float round3(float v) {
        return Math.round(v * 1000.0f) / 1000.0f;
    }
}
