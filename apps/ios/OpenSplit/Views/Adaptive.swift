import SwiftUI

/// The screen a route opens.
struct RouteView: View {
    let route: Route

    var body: some View {
        switch route {
        case .group(let id): GroupDetailView(groupId: id)
        case .friend(let id): FriendDetailView(friendId: id)
        case .expense(let id): ExpenseDetailView(expenseId: id)
        }
    }
}

/// Wide enough for a list beside its detail. Decided by the space the window
/// has, never by device: iPad, and the unfolded iPhone Duo held sideways
/// (678 pt), get two columns; iPhones (at most 440 pt) and the unfolded Duo
/// upright (466 pt, with its tab bar at the side) keep one.
let twoColumnMinWidth: CGFloat = 500

extension EnvironmentValues {
    /// Set for a list that is the left column of a two-column layout: its rows
    /// select instead of pushing. See RouteLink.
    @Entry var routeSelection: Binding<Route?>? = nil
}

/// A list tab that adapts to the space it has:
///
/// - narrow (iPhones, the folded Duo, a narrow iPad window): one stack, the
///   list and then what it opens, as on every iPhone;
/// - wide (iPad, the unfolded Duo): the list on the left and the open item on
///   the right, where an expense opens in turn.
///
/// Both layouts read and write the same path, so a fold or a window resize
/// keeps whatever is open. The columns are built here rather than with
/// NavigationSplitView, which follows the size class: an iPhone Duo turned
/// sideways can report a compact width while it has room for two columns.
struct ListDetail<List: View>: View {
    @Binding var path: [Route]
    /// Shown on the right when nothing is open, e.g. "Choose a group".
    let placeholder: String
    let placeholderIcon: String
    @ViewBuilder let list: () -> List

    @State private var width: CGFloat = 0

    var body: some View {
        layout
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
    }

    @ViewBuilder
    private var layout: some View {
        if width >= twoColumnMinWidth {
            HStack(spacing: 0) {
                NavigationStack {
                    list().environment(\.routeSelection, selection)
                }
                .frame(width: min(380, max(300, width * 0.36)))
                Divider().ignoresSafeArea()
                NavigationStack(path: pushed) {
                    if let root = path.first {
                        RouteView(route: root)
                            // A new item is a new screen: its own state and loading.
                            .id(root)
                            .withRoutes()
                    } else {
                        ContentUnavailableView(placeholder, systemImage: placeholderIcon)
                    }
                }
                .frame(maxWidth: .infinity)
            }
        } else {
            NavigationStack(path: $path) {
                list().withRoutes()
            }
        }
    }

    /// The item chosen in the list: the first route of the path.
    private var selection: Binding<Route?> {
        Binding(get: { path.first }, set: { path = $0.map { [$0] } ?? [] })
    }

    /// What was opened from that item (an expense), in the right column.
    private var pushed: Binding<[Route]> {
        Binding(get: { Array(path.dropFirst()) }, set: { path = Array(path.prefix(1)) + $0 })
    }
}

/// A list row that opens a route: it pushes on narrow screens, and selects
/// (showing the item in the right column) in the left column of a wide layout.
struct RouteLink<Label: View>: View {
    let route: Route
    @ViewBuilder let label: () -> Label
    @Environment(\.routeSelection) private var selection

    var body: some View {
        if let selection {
            let chosen = selection.wrappedValue == route
            Button { selection.wrappedValue = route } label: {
                label().contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .listRowBackground(chosen ? Theme.banana.opacity(0.22) : nil)
            .accessibilityAddTraits(chosen ? .isSelected : [])
        } else {
            NavigationLink(value: route, label: label)
        }
    }
}

extension View {
    /// Keeps a list or form at a comfortable reading width on wide screens,
    /// centred, while it still scrolls from the window's edges.
    func readableWidth(_ maxWidth: CGFloat = 720) -> some View {
        modifier(ReadableWidth(maxWidth: maxWidth))
    }
}

private struct ReadableWidth: ViewModifier {
    let maxWidth: CGFloat
    /// Starts at the system's inset so grouped sections keep their rounded
    /// cards: setting a smaller margin would stretch them edge to edge.
    @State private var margin: CGFloat = 16

    func body(content: Content) -> some View {
        content
            .listStyle(.insetGrouped)
            .contentMargins(.horizontal, margin, for: .scrollContent)
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width in
                // The usual inset (16 pt on phones, 20 on wider screens), or
                // more to keep the content at a readable width.
                margin = max(width < 500 ? 16 : 20, (width - maxWidth) / 2)
            }
    }
}
