import Foundation

// MARK: - Arknights PRTS Vector Glyphs (Exact 1:1 with Web client/src/icons/prtsGlyphs.ts)

enum PrtsGlyph: String, Sendable, CaseIterable {
    case dashboard = "prts-dashboard"
    case automation = "prts-automation"
    case combat = "prts-combat"
    case roguelike = "prts-roguelike"
    case training = "prts-training"
    case tools = "prts-tools"
    case logs = "prts-logs"
    case statistics = "prts-statistics"
    case config = "prts-config"
    case mastery = "prts-mastery"
    case operatorDossier = "prts-operator_dossier"
    case storeCart = "prts-store_cart"
    case annihilation = "prts-annihilation"
    case credit = "prts-credit"
    case sanity = "prts-sanity"
    case `protocol` = "prts-protocol"
    case target = "prts-target"
    case star = "prts-star"
    case starFilled = "prts-star_filled"
    case crown = "prts-crown"
    case compass = "prts-compass"
    case packageBox = "prts-package_box"
    case packageOpen = "prts-package_open"
    case gift = "prts-gift"
    case users = "prts-users"
    case building = "prts-building"
    case shieldCheck = "prts-shield_check"

    var assetName: String { rawValue }
}
