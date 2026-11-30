// swift-tools-version: 6.0
import PackageDescription

/// The money math, ported from packages/core. It must pass the same JSON
/// test vectors (packages/test-vectors), so iOS and the web always agree on
/// every cent.
let package = Package(
    name: "MoneyCore",
    // Int128 (exact intermediate math) needs iOS 18 / macOS 15.
    platforms: [.iOS(.v18), .macOS(.v15)],
    products: [.library(name: "MoneyCore", targets: ["MoneyCore"])],
    targets: [
        .target(name: "MoneyCore"),
        .testTarget(name: "MoneyCoreTests", dependencies: ["MoneyCore"]),
    ]
)
