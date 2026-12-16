// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "LaPlumaCore",
    platforms: [
        .iOS("26.0"),
        .macOS(.v15),
    ],
    products: [
        .library(
            name: "LaPlumaCore",
            targets: ["LaPlumaCore"]
        ),
    ],
    targets: [
        .target(
            name: "LaPlumaCore"
        ),
        .testTarget(
            name: "LaPlumaCoreTests",
            dependencies: ["LaPlumaCore"]
        ),
    ]
)
