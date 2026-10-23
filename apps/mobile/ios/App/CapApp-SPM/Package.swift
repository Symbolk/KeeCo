// swift-tools-version: 5.9
// The local SPM wrapper package from the official Capacitor 8.5.3 SPM
// template shape: the Xcode project references this package
// (XCLocalSwiftPackageReference + product dependency) instead of
// CocoaPods. Pinned EXACTLY to Capacitor 8.5.3 — the shared owner's pinned
// version; the repository tag was verified by git ls-remote at
// 4c7f346d16196e21fbe23d4a7a6fc7af62af6742 — because "from: 8.0.0" would
// silently drift to a later minor with different bridge internals than
// the ones this app's policy layer is verified against.
import PackageDescription

let package = Package(
    name: "CapApp-SPM",
    platforms: [.iOS(.v15)],
    products: [
        .library(
            name: "CapApp-SPM",
            targets: ["CapApp-SPM"]
        ),
    ],
    dependencies: [
        .package(url: "https://github.com/ionic-team/capacitor-swift-pm.git", exact: "8.5.3"),
    ],
    targets: [
        .target(
            name: "CapApp-SPM",
            dependencies: [
                .product(name: "Capacitor", package: "capacitor-swift-pm"),
                .product(name: "Cordova", package: "capacitor-swift-pm"),
            ],
            path: "Sources/CapApp-SPM"
        ),
    ]
)
