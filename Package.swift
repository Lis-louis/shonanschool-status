// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "CampusHub",
    defaultLocalization: "ja",
    platforms: [.macOS(.v14)],
    dependencies: [.package(url: "https://github.com/sparkle-project/Sparkle", exact: "2.11.1")],
    targets: [
        .executableTarget(
            name: "CampusHub",
            dependencies: [.product(name: "Sparkle", package: "Sparkle")],
            resources: [.copy("Resources/Appearance")],
            linkerSettings: [.unsafeFlags(["-Xlinker", "-rpath", "-Xlinker", "@executable_path/../Frameworks"])]
        ),
        .testTarget(name: "CampusHubTests", dependencies: ["CampusHub"]),
    ]
)
