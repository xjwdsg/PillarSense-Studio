# PillarSense Studio

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Electron](https://img.shields.io/badge/Electron-33-47848F?logo=electron&logoColor=white)](https://www.electronjs.org/)
[![Vue 3](https://img.shields.io/badge/Vue-3.5-4FC08D?logo=vuedotjs&logoColor=white)](https://vuejs.org/)
[![Three.js](https://img.shields.io/badge/Three.js-0.170-000000?logo=threedotjs&logoColor=white)](https://threejs.org/)
[![Spring Boot](https://img.shields.io/badge/Spring%20Boot-3.4-6DB33F?logo=springboot&logoColor=white)](https://spring.io/projects/spring-boot)
[![ONNX Runtime](https://img.shields.io/badge/ONNX%20Runtime-1.20-005CED)](https://onnxruntime.ai/)

**PillarSense Studio** 是一款面向自动驾驶与机器人感知场景的 **跨平台桌面端激光雷达点云检视与 AI 3D 标注工作台**。项目融合了高性能 Three.js 3D 渲染、本地 Java + ONNX Runtime（PointPillars）3D 目标检测推理以及自然语言 AI Agent 视口操控，打造「AI 自动预标注 → 三视图精修 → 多帧连续标注 → 标准格式导出」的完整本地化闭环。

---

## 核心功能

### 1. 高性能多格式点云引擎
- **零 JSON 二进制读取**：Electron 开启 `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`，通过原生 IPC 直接传输 `Uint8Array` 二进制流。
- **多格式支持**：支持 `.pcd`（ASCII / Binary）、KITTI `.bin`、NumPy `.npy`（`float32` / `float64`），支持单文件、多选多帧及文件夹递归批量导入。
- **实时着色与视角控制**：按高度（Z 轴彩虹色）/ 按反射强度（Intensity）/ 单色切换，点大小滑块，自由透视 / 俯视图（BEV）/ 重置视角平滑过渡。

### 2. 本地 AI 一键 3D 预标注（Spring Boot + ONNX Runtime）
- 前端将点云打包为小端序 `Float32Array`（`[x, y, z, intensity]`）二进制流，通过 `application/octet-stream` 直传本地 Spring Boot 接口 `POST /api/detect/pointcloud`。
- 后端集成 **Microsoft ONNX Runtime（Java 21）**，对齐 **OpenPCDet KITTI 3-class PointPillars**（`voxels / voxel_idxs / voxel_num` → `cls_preds / box_preds / dir_cls_preds`）完成 Pillar 体素化、Anchor 解码与 BEV NMS 去重，并内置自适应地面高度/反射率归一化与纯 Java 聚类兜底引擎。

### 3. 专业级 3D 标注与三视图精修工作流
- **3D 变换手柄 + 防误触锁定**：选中 3D 框挂载 `TransformControls`（平移 `W` / 旋转 `E` / 缩放 `R`），新建框就地生成不跳视角，拖动标注框手柄时自动锁定点云相机。
- **单框三视图精修小窗**：选中任意 3D 框自动在右下角弹出**俯视（Top）/ 侧视（Side）/ 正视（Front）**正交投影小窗，支持直接拖拽四条黄边单边伸缩贴紧点云边缘。
- **属性精确编辑**：右侧面板一键切换目标类别（`Car` / `Pedestrian` / `Cyclist` / `Truck`），支持 `X/Y/Z`、`L/W/H`、`Yaw` 角度滑块与快捷旋转双向实时联动。
- **撤销 / 重做与标准导出**：50 步历史栈（`Ctrl+Z / Ctrl+Y`）、`Delete` 删除、一键「清空全部」，以及 **JSON / 标准 KITTI `.txt`** 双向导入导出。

### 4. 多帧序列时间轴与连续帧标注
- 批量导入文件夹或多选多个点云文件后，底部自动展示帧时间轴，支持 `← / →` 切帧、`Space` 自动播放与速度切换（`2 / 4 / 8 FPS`）。
- 支持**每帧独立标注缓存**，切帧保持视角稳定，支持**一键复制上一帧标注**快速微调。

### 5. 点云工程检视工具集
- **RANSAC 自适应坡度地面分割**：拟合路面平面方程 $ax + by + cz + d = 0$，支持「正常 / 地面暗灰 / 隐藏地面」三态切换并实时显示路面坡度。
- **Z 轴高度双滑块裁剪**：基于 `BufferGeometry` 索引缓冲零拷贝过滤地面与高空树冠点云。
- **两点 3D 测距标尺（`M`）**：吸附真实点云坐标，绘制空间连线与垂线，实时读出空间距离、水平距离及 $\Delta X / \Delta Y / \Delta Z$ 高度差。
- **地面距离同心圆标尺**：自动贴合路面的 `10m / 20m / 30m / 50m` 雷达刻度环。

### 6. AI Agent 自然语言智能检视
- 统一 `AgentResponse` + `UIAction` 指令分发协议（`focus_camera`、`set_color_mode`、`set_camera_view`、`highlight_points`、`update_boxes`），支持通过自然语言操控 3D 视口、聚焦目标与按距离高亮点云。

---

## 快捷键一览

| 快捷键 | 功能 |
| :--- | :--- |
| `W` / `E` / `R` | 切换 3D 标注框 平移 / 旋转 / 缩放模式 |
| `M` | 开启 / 关闭两点 3D 测距标尺 |
| `←` / `→` | 上一帧 / 下一帧（多帧模式下） |
| `Space` | 自动播放 / 暂停（多帧模式下） |
| `Ctrl + Z` | 撤销上一步标注操作 |
| `Ctrl + Y` / `Ctrl + Shift + Z` | 重做操作 |
| `Delete` / `Backspace` | 删除当前选中的 3D 标注框 |
| `Esc` | 退出测距模式 / 取消选中框 |

---

## 目录结构

```text
PillarSense-Studio/
├── electron/
│   ├── main/                 # Electron 主进程（窗口、二进制文件 IPC、Java Sidecar 管理）
│   └── preload/              # contextBridge 安全通信桥接
├── src/
│   ├── core/pointcloud/      # 点云解析 (.pcd/.bin/.npy)、RANSAC 地面分割、Three.js 渲染核心
│   ├── services/             # Agent 服务与 UIAction 执行器
│   ├── stores/               # Pinia 状态管理（场景、多帧缓存、撤销栈、Agent 对话）
│   └── components/           # TopBar、Viewport3D、BoxTriView、TimelineBar、RightPanel 等
├── backend/                  # 独立 Spring Boot 3 + ONNX Runtime (Java 21) 一键 3D 检测后端
├── .github/workflows/        # GitHub Actions 自动打包 Windows .exe 与后端 JAR
├── electron-builder.yml      # Windows 安装包 (NSIS) 与绿色便携版打包配置
└── LICENSE                   # MIT 开源协议
```

---

## 快速开始

### 环境要求
- **Node.js** >= 20（推荐 22）
- **JDK 21** & **Maven 3.9+**（如需运行本地 Spring Boot ONNX 推理后端）

### 1. 安装依赖并启动桌面端
```bash
npm install
npm run dev
```

### 2. 启动本地 Spring Boot ONNX 后端（可选，用于「一键 AI 标注」）
```bash
mvn -f backend/pom.xml spring-boot:run
```
启动后后端监听 `http://127.0.0.1:8080`，在桌面端点击顶部 **「一键 AI 标注」** 即可完成推理并渲染 3D 标注框。

---

## 打包 Windows `.exe` 安装包（内置精简 JRE + Java 后端，双击即用）

安装包已通过 JDK 21 `jlink` 内置精简 JRE 与 Spring Boot ONNX 后端 JAR，**目标 Windows 电脑无需安装 Java 或配置任何环境**，双击启动即自动在后台拉起本地推理服务，关闭窗口自动清理进程。

### 本地手动打包
```bash
npm run build:win
```
打包产物位于 `release/` 目录：
- `PillarSense Studio-Setup-1.0.1-x64.exe`（NSIS 安装程序）
- `PillarSense Studio-Portable-1.0.1-x64.exe`（免安装便携版）

### GitHub Actions 自动打包发布
本项目已配置 [.github/workflows/build-release.yml](.github/workflows/build-release.yml)：
1. **自动发布 Release**：推送以 `v` 开头的标签（例如 `git tag v1.0.1 && git push origin v1.0.1`），GitHub Actions 将在 `windows-latest` 自动构建后端 JAR、生成精简 JRE 并打包成开箱即用的 `.exe` 安装包与便携版，自动创建 GitHub Release 附带下载链接；
2. **手动触发构建**：也可在 GitHub 仓库的 **Actions → Build & Release Windows Installer → Run workflow** 手动触发，并在 Artifacts 中下载安装包。

---

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源，欢迎自由使用、修改与二次开发。
