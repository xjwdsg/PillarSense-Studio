package com.lidar.detector.agent;

import com.lidar.detector.model.BoundingBox3D;
import dev.langchain4j.agent.tool.P;
import dev.langchain4j.agent.tool.Tool;

import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;

/**
 * 暴露给通义千问（LangChain4j Tool Calling）的 3D 视口控制工具集。
 * 每个 @Tool 方法被模型调用时，会实时通过 actionEmitter 将结构化 UIAction 推送给前端执行。
 */
public class ViewportTools {

    private final Consumer<Map<String, Object>> actionEmitter;
    private final List<BoundingBox3D> currentBoxes;

    public ViewportTools(Consumer<Map<String, Object>> actionEmitter, List<BoundingBox3D> currentBoxes) {
        this.actionEmitter = actionEmitter;
        this.currentBoxes = currentBoxes != null ? currentBoxes : List.of();
    }

    @Tool("切换 3D 视口相机视角。可选值：perspective(自由透视)、bev(俯视图/鸟瞰图)、reset(重置默认视角)")
    public String setCameraView(@P("视角模式：perspective、bev 或 reset") String view) {
        String normalized = switch (view == null ? "reset" : view.trim().toLowerCase()) {
            case "bev", "top" -> "bev";
            case "perspective", "3d" -> "perspective";
            default -> "reset";
        };
        emit(Map.of("type", "set_camera_view", "view", normalized));
        return "已发送切换视角指令: " + normalized;
    }

    @Tool("将 3D 相机平滑聚焦并选中指定 ID 的标注框")
    public String focusCameraOnBox(@P("标注框 ID，例如 car-1、car-2、ped-3") String boxId) {
        if (boxId == null || boxId.isBlank()) {
            return "未提供有效的 boxId";
        }
        boolean exists = currentBoxes.stream().anyMatch(b -> b.id().equalsIgnoreCase(boxId.trim()));
        if (!exists && !currentBoxes.isEmpty()) {
            return "当前场景未找到 boxId=" + boxId + "，请从上下文 boxes 中选择正确的 ID";
        }
        emit(Map.of("type", "focus_camera", "boxId", boxId.trim()));
        return "已发送聚焦标注框指令: " + boxId;
    }

    @Tool("将 3D 相机平滑聚焦到指定的三维空间坐标 [x, y, z]（单位：米）")
    public String focusCameraOnPosition(
            @P("X 坐标（米）") double x,
            @P("Y 坐标（米）") double y,
            @P("Z 坐标（米）") double z
    ) {
        emit(Map.of("type", "focus_camera", "position", List.of(x, y, z)));
        return String.format("已发送聚焦坐标指令: [%.2f, %.2f, %.2f]", x, y, z);
    }

    @Tool("切换点云着色模式。可选值：height(按Z轴高度彩虹色)、intensity(按反射强度)、solid(单色)")
    public String setColorMode(@P("着色模式：height、intensity 或 solid") String mode) {
        String normalized = switch (mode == null ? "height" : mode.trim().toLowerCase()) {
            case "intensity" -> "intensity";
            case "solid" -> "solid";
            default -> "height";
        };
        emit(Map.of("type", "set_color_mode", "mode", normalized));
        return "已发送切换着色模式指令: " + normalized;
    }

    @Tool("调节 3D 点云渲染点的大小，合理范围为 0.03 到 0.25，默认 0.08")
    public String setPointSize(@P("点大小，范围 0.03~0.25") double size) {
        double clamped = Math.max(0.03, Math.min(0.25, size));
        emit(Map.of("type", "set_point_size", "size", Math.round(clamped * 100.0) / 100.0));
        return String.format("已发送调整点大小指令: %.2f", clamped);
    }

    @Tool("按距离或高度范围高亮点云，或清除当前高亮。例如高亮 15 米内的点时传 maxDistance=15, clear=false；清除高亮时传 clear=true")
    public String highlightPoints(
            @P(value = "最大距离（米），不限制则传 null", required = false) Double maxDistance,
            @P(value = "最小距离（米），不限制则传 null", required = false) Double minDistance,
            @P(value = "最小高度 Z（米），不限制则传 null", required = false) Double minZ,
            @P(value = "最大高度 Z（米），不限制则传 null", required = false) Double maxZ,
            @P(value = "是否清除高亮（true 表示清除）", required = false) Boolean clear
    ) {
        Map<String, Object> action = new LinkedHashMap<>();
        action.put("type", "highlight_points");
        if (Boolean.TRUE.equals(clear)) {
            action.put("condition", null);
            emit(action);
            return "已清除点云高亮";
        }
        Map<String, Object> cond = new LinkedHashMap<>();
        if (maxDistance != null) cond.put("maxDistance", maxDistance);
        if (minDistance != null) cond.put("minDistance", minDistance);
        if (minZ != null) cond.put("minZ", minZ);
        if (maxZ != null) cond.put("maxZ", maxZ);
        action.put("condition", cond.isEmpty() ? null : cond);
        emit(action);
        return "已发送高亮点云指令: " + cond;
    }

    @Tool("选中或取消选中某个 3D 标注框，并可同时切换变换操作模式（translate 平移 / rotate 旋转 / scale 缩放）")
    public String selectBox(
            @P(value = "要选中的标注框 ID，传空字符串或 null 表示取消选中", required = false) String boxId,
            @P(value = "变换模式：translate、rotate 或 scale", required = false) String transformMode
    ) {
        Map<String, Object> action = new LinkedHashMap<>();
        action.put("type", "select_box");
        action.put("boxId", (boxId == null || boxId.isBlank()) ? null : boxId.trim());
        if (transformMode != null && !transformMode.isBlank()) {
            String tm = transformMode.trim().toLowerCase();
            if (tm.equals("translate") || tm.equals("rotate") || tm.equals("scale")) {
                action.put("transformMode", tm);
            }
        }
        emit(action);
        return "已发送选中框指令: boxId=" + action.get("boxId");
    }

    @Tool("在 3D 场景中新增一个标注框")
    public String addBoundingBox(
            @P("标注框唯一 ID，例如 car-4、ped-5") String id,
            @P("目标类别：Car、Pedestrian、Cyclist 或 Truck") String label,
            @P("中心 X 坐标（米）") double x,
            @P("中心 Y 坐标（米）") double y,
            @P("中心 Z 坐标（米）") double z,
            @P("长度 L（米），小轿车约 4.5，行人约 0.75") double length,
            @P("宽度 W（米），小轿车约 1.9，行人约 0.75") double width,
            @P("高度 H（米），小轿车约 1.6，行人约 1.75") double height,
            @P("绕 Z 轴偏航角（弧度），默认 0") double yaw
    ) {
        BoundingBox3D box = new BoundingBox3D(
                id,
                label,
                new float[]{(float) x, (float) y, (float) z},
                new float[]{(float) length, (float) width, (float) height},
                (float) yaw,
                true,
                0.95f
        );
        emit(Map.of("type", "update_boxes", "mode", "add", "boxes", List.of(box)));
        return "已新增标注框: " + label + " (#" + id + ")";
    }

    @Tool("局部修改已有 3D 标注框的类别、中心坐标、尺寸或偏航角（未传入的参数保持不变）")
    public String modifyBox(
            @P("要修改的标注框 ID") String boxId,
            @P(value = "新类别，例如 Car、Truck、Pedestrian、Cyclist", required = false) String label,
            @P(value = "新中心 X（米）", required = false) Double x,
            @P(value = "新中心 Y（米）", required = false) Double y,
            @P(value = "新中心 Z（米）", required = false) Double z,
            @P(value = "新长度 L（米）", required = false) Double length,
            @P(value = "新宽度 W（米）", required = false) Double width,
            @P(value = "新高度 H（米）", required = false) Double height,
            @P(value = "新偏航角 yaw（弧度）", required = false) Double yaw
    ) {
        Map<String, Object> patch = new HashMap<>();
        if (label != null && !label.isBlank()) patch.put("label", label.trim());
        if (x != null || y != null || z != null) {
            BoundingBox3D orig = findBox(boxId);
            float ox = orig != null ? orig.center()[0] : 0f;
            float oy = orig != null ? orig.center()[1] : 0f;
            float oz = orig != null ? orig.center()[2] : 0.8f;
            patch.put("center", List.of(x != null ? x : ox, y != null ? y : oy, z != null ? z : oz));
        }
        if (length != null || width != null || height != null) {
            BoundingBox3D orig = findBox(boxId);
            float ol = orig != null ? orig.size()[0] : 4.2f;
            float ow = orig != null ? orig.size()[1] : 1.9f;
            float oh = orig != null ? orig.size()[2] : 1.6f;
            patch.put("size", List.of(length != null ? length : ol, width != null ? width : ow, height != null ? height : oh));
        }
        if (yaw != null) patch.put("yaw", yaw);

        emit(Map.of("type", "modify_box", "boxId", boxId.trim(), "patch", patch));
        return "已发送修改标注框指令: " + boxId;
    }

    @Tool("显示或隐藏指定的标注框。如果要操作全部框，boxIds 传入 ['all']")
    public String setBoxVisibility(
            @P("标注框 ID 列表，例如 ['ped-3']，操作全部时传 ['all']") List<String> boxIds,
            @P("true 表示显示，false 表示隐藏") boolean visible
    ) {
        Object target = (boxIds != null && boxIds.size() == 1 && "all".equalsIgnoreCase(boxIds.get(0)))
                ? "all"
                : boxIds;
        emit(Map.of("type", "set_box_visibility", "boxIds", target, "visible", visible));
        return "已发送标注框显隐指令: visible=" + visible;
    }

    @Tool("删除指定的标注框。如果要清空全部标注框，boxIds 传入 ['all']")
    public String deleteBoxes(@P("要删除的标注框 ID 列表，清空全部传 ['all']") List<String> boxIds) {
        Object target = (boxIds != null && boxIds.size() == 1 && "all".equalsIgnoreCase(boxIds.get(0)))
                ? "all"
                : boxIds;
        emit(Map.of("type", "delete_boxes", "boxIds", target));
        return "已发送删除标注框指令: " + target;
    }

    @Tool("触发当前帧点云的一键 AI 3D 目标检测自动标注")
    public String triggerAutoDetect() {
        emit(Map.of("type", "trigger_auto_detect"));
        return "已触发前端一键 AI 自动标注流程";
    }

    private BoundingBox3D findBox(String boxId) {
        if (boxId == null) return null;
        return currentBoxes.stream()
                .filter(b -> b.id().equalsIgnoreCase(boxId.trim()))
                .findFirst()
                .orElse(null);
    }

    private void emit(Map<String, Object> action) {
        actionEmitter.accept(action);
    }
}
