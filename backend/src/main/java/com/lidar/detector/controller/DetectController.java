package com.lidar.detector.controller;

import com.lidar.detector.model.BoundingBox3D;
import com.lidar.detector.service.PointCloudDetectorService;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.CrossOrigin;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

@RestController
@RequestMapping("/api/detect")
@CrossOrigin(origins = "*")
public class DetectController {

    private final PointCloudDetectorService detectorService;

    public DetectController(PointCloudDetectorService detectorService) {
        this.detectorService = detectorService;
    }

    /**
     * 一键 3D 目标检测标注接口：
     * 接收前端发送的小端序 Float32 二进制点云流 [x, y, z, intensity, ...]，
     * 返回检测到的 3D 标注框列表。
     */
    @PostMapping(
            value = "/pointcloud",
            consumes = MediaType.APPLICATION_OCTET_STREAM_VALUE,
            produces = MediaType.APPLICATION_JSON_VALUE
    )
    public List<BoundingBox3D> detectPointCloud(@RequestBody byte[] rawFloat32Bytes) {
        return detectorService.detect(rawFloat32Bytes);
    }
}
