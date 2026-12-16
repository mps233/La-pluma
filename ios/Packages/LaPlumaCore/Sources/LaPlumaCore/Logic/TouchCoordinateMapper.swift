import Foundation

public struct RenderedVideoGeometry: Sendable, Equatable {
    public let actualWidth: Double
    public let actualHeight: Double
    public let offsetX: Double
    public let offsetY: Double

    public init(actualWidth: Double, actualHeight: Double, offsetX: Double, offsetY: Double) {
        self.actualWidth = actualWidth
        self.actualHeight = actualHeight
        self.offsetX = offsetX
        self.offsetY = offsetY
    }
}

public struct MappedTouchPoint: Sendable, Equatable {
    public let x: Int
    public let y: Int
    public let width: Int
    public let height: Int

    public init(x: Int, y: Int, width: Int, height: Int) {
        self.x = x
        self.y = y
        self.width = width
        self.height = height
    }
}

public enum TouchCoordinateMapper {
    /// Computes the aspect-fit rectangle of the video inside a container view.
    public static func renderedGeometry(
        containerWidth: Double,
        containerHeight: Double,
        videoWidth: Double,
        videoHeight: Double
    ) -> RenderedVideoGeometry? {
        guard containerWidth > 0, containerHeight > 0, videoWidth > 0, videoHeight > 0 else { return nil }
        let ratio = videoWidth / videoHeight
        if containerWidth / containerHeight > ratio {
            let actualW = containerHeight * ratio
            return RenderedVideoGeometry(
                actualWidth: actualW,
                actualHeight: containerHeight,
                offsetX: (containerWidth - actualW) / 2,
                offsetY: 0
            )
        }
        let actualH = containerWidth / ratio
        return RenderedVideoGeometry(
            actualWidth: containerWidth,
            actualHeight: actualH,
            offsetX: 0,
            offsetY: (containerHeight - actualH) / 2
        )
    }

    /// Maps a touch point in the local container view into device pixel coordinates.
    public static func mapPoint(
        localX: Double,
        localY: Double,
        containerWidth: Double,
        containerHeight: Double,
        videoWidth: Double,
        videoHeight: Double,
        targetWidth: Int,
        targetHeight: Int,
        requireInside: Bool
    ) -> MappedTouchPoint? {
        guard targetWidth > 0, targetHeight > 0,
              let g = renderedGeometry(
                containerWidth: containerWidth,
                containerHeight: containerHeight,
                videoWidth: videoWidth,
                videoHeight: videoHeight
              )
        else { return nil }

        let relX = localX - g.offsetX
        let relY = localY - g.offsetY
        if requireInside && (relX < 0 || relX > g.actualWidth || relY < 0 || relY > g.actualHeight) {
            return nil
        }

        let normX = (relX / g.actualWidth) * Double(targetWidth)
        let normY = (relY / g.actualHeight) * Double(targetHeight)
        let x = Swift.max(0, Swift.min(targetWidth - 1, Int(normX.rounded())))
        let y = Swift.max(0, Swift.min(targetHeight - 1, Int(normY.rounded())))
        return MappedTouchPoint(x: x, y: y, width: targetWidth, height: targetHeight)
    }

    /// Reconciles scrcpy display size orientation with incoming video frame orientation.
    public static func resolveTargetSize(
        deviceWidth: Int,
        deviceHeight: Int,
        videoWidth: Int,
        videoHeight: Int
    ) -> (width: Int, height: Int) {
        guard deviceWidth > 0, deviceHeight > 0, videoWidth > 0, videoHeight > 0 else {
            return (deviceWidth, deviceHeight)
        }
        let videoLandscape = videoWidth > videoHeight
        let deviceLandscape = deviceWidth > deviceHeight
        return videoLandscape != deviceLandscape
            ? (deviceHeight, deviceWidth)
            : (deviceWidth, deviceHeight)
    }
}
