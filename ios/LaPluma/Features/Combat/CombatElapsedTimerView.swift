import LaPlumaCore
import SwiftUI

/// Isolated leaf view that parses an ISO-8601 start timestamp and renders live elapsed time
/// via SwiftUI's native `Text(_:style: .timer)` without triggering parent view re-renders.
struct CombatElapsedTimerView: View {
    let startedAtISO: String?

    private var startDate: Date? {
        guard let iso = startedAtISO, !iso.isEmpty else { return nil }
        return (try? Date(iso, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)))
            ?? (try? Date(iso, strategy: .iso8601))
    }

    var body: some View {
        if let startDate {
            Text(startDate, style: .timer)
                .monospacedDigit()
        }
    }
}
