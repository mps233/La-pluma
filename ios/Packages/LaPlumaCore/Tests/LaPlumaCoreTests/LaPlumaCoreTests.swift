import Foundation
import Testing
@testable import LaPlumaCore

@Suite("LaPlumaCore")
struct LaPlumaCoreTests {
    @Test("SanityCalculator computes live recovery from completeRecoveryTime")
    func liveSanityRecovery() {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "Asia/Shanghai")!
        let now = Date(timeIntervalSince1970: 1_797_400_000)
        // 120 sanity missing -> 120 * 360 = 43200s remaining
        let sanity = SklandSanity(
            current: 80,
            max: 210,
            completeRecoveryTime: now.timeIntervalSince1970 + 120 * 360
        )
        let reading = SanityCalculator.compute(from: sanity, now: now, calendar: cal)
        #expect(reading != nil)
        #expect(reading?.current == 90)
        #expect(reading?.max == 210)
        #expect(reading?.isFull == false)
        #expect(reading?.isHigh == false)
        #expect(reading?.fullAtLabel != nil)
    }

    @Test("SanityCalculator flags full and high thresholds accurately")
    func sanityThresholds() {
        let now = Date()
        let full = SanityCalculator.compute(from: SklandSanity(current: 210, max: 210), now: now)
        #expect(full?.isFull == true)
        #expect(full?.isHigh == false)
        #expect(full?.fullAtLabel == nil)

        let high = SanityCalculator.compute(
            from: SklandSanity(current: 195, max: 210, completeRecoveryTime: now.timeIntervalSince1970 + 15 * 360),
            now: now
        )
        #expect(high?.isFull == false)
        #expect(high?.isHigh == true)
        #expect(high?.current == 195)
    }

    @Test("DashboardFormatter formats concise running progress and strips verbose prefixes")
    func formatterProgressAndTitles() {
        #expect(DashboardFormatter.formatRunningProgress(step: 2, total: 6, message: nil) == "第 2 / 6 步")
        #expect(DashboardFormatter.formatRunningProgress(step: nil, total: nil, message: "正在执行: 理智作战 (3/7)") == "第 3 / 7 步")
        #expect(DashboardFormatter.formatRunningProgress(step: nil, total: nil, message: "准备就绪") == "")

        #expect(DashboardFormatter.normalizeFlowTaskTitle("正在执行: 自动公招") == "自动公招")
        #expect(DashboardFormatter.normalizeFlowTaskTitle("今日流程 dashboard-quick-start") == "今日流程")
        #expect(DashboardFormatter.normalizeFlowTaskTitle("自动战斗作业", compact: true) == "自动战斗")
        #expect(DashboardFormatter.normalizeFlowTaskTitle("自动战斗作业", compact: false) == "自动战斗作业")
    }

    @Test("TouchCoordinateMapper maps aspect-fit landscape video inside portrait container")
    func touchMappingWithLetterbox() {
        // 400x400 container, 16:9 video -> rendered rect is 400x225 centered at y = 87.5
        let geo = TouchCoordinateMapper.renderedGeometry(
            containerWidth: 400, containerHeight: 400,
            videoWidth: 1280, videoHeight: 720
        )
        #expect(geo != nil)
        #expect(abs((geo?.actualWidth ?? 0) - 400) < 0.01)
        #expect(abs((geo?.actualHeight ?? 0) - 225) < 0.01)
        #expect(abs((geo?.offsetY ?? 0) - 87.5) < 0.01)

        // Point inside letterbox bar should be rejected when requireInside == true
        let outside = TouchCoordinateMapper.mapPoint(
            localX: 200, localY: 20,
            containerWidth: 400, containerHeight: 400,
            videoWidth: 1280, videoHeight: 720,
            targetWidth: 1280, targetHeight: 720,
            requireInside: true
        )
        #expect(outside == nil)

        // Center of container maps to center of 1280x720
        let center = TouchCoordinateMapper.mapPoint(
            localX: 200, localY: 200,
            containerWidth: 400, containerHeight: 400,
            videoWidth: 1280, videoHeight: 720,
            targetWidth: 1280, targetHeight: 720,
            requireInside: true
        )
        #expect(center == MappedTouchPoint(x: 640, y: 360, width: 1280, height: 720))
    }

    @Test("ServerURLNormalizer handles bare host:port and WebSocket upgrade")
    func serverURLNormalization() {
        let url = ServerURLNormalizer.normalize("mps.sgponte:32123/")
        #expect(url?.absoluteString == "http://mps.sgponte:32123")

        let https = ServerURLNormalizer.normalize("https://la-pluma.example.com/")
        #expect(https?.absoluteString == "https://la-pluma.example.com")

        let ws = ServerURLNormalizer.webSocketURL(
            baseURL: url!,
            path: "/webrtc-signaling/connect_client",
            queryItems: [URLQueryItem(name: "token", value: "abc")]
        )
        #expect(ws?.absoluteString == "ws://mps.sgponte:32123/webrtc-signaling/connect_client?token=abc")
    }
}
