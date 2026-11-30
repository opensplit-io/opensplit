/// CSV export in the Splitwise layout, ported from packages/core/src/csv.ts.

/// Quote one CSV field (RFC 4180). A field that starts with =, +, -, @, tab or
/// carriage return gets a leading single quote so a spreadsheet does not run
/// it as a formula. Amounts are passed as `raw` and never prefixed.
public func csvField(_ value: String, raw: Bool = false) -> String {
    var text = value
    if !raw, let first = text.unicodeScalars.first, "=+-@\t\r".unicodeScalars.contains(first) {
        text = "'" + text
    }
    let needsQuotes = text.unicodeScalars.contains { $0 == "\"" || $0 == "," || $0 == "\r" || $0 == "\n" } || text != jsTrim(text)
    if needsQuotes {
        return "\"" + text.replacingOccurrences(of: "\"", with: "\"\"") + "\""
    }
    return text
}

public enum CsvCell {
    case text(String)
    case raw(String)
}

public func csvRow(_ cells: [CsvCell]) -> String {
    cells.map {
        switch $0 {
        case .text(let t): csvField(t)
        case .raw(let r): csvField(r, raw: true)
        }
    }.joined(separator: ",")
}

public struct ExportRow: Codable, Equatable, Sendable {
    public var date: String
    public var description: String
    public var category: String
    public var currency: String
    /// Expense total, minor units.
    public var cost: Minor
    /// Each person's net for the expense, in the order of `people`.
    public var nets: [Minor]
}

/// Date, Description, Category, Cost, Currency, then one column per person
/// with that person's net. Lines end with CRLF.
public func exportCsv(people: [String], rows: [ExportRow]) throws -> String {
    var lines = [csvRow(["Date", "Description", "Category", "Cost", "Currency"].map(CsvCell.text) + people.map(CsvCell.text))]
    for row in rows {
        var cells: [CsvCell] = [.text(row.date), .text(row.description), .text(row.category), .raw(try formatAmount(row.cost, row.currency)), .text(row.currency)]
        for net in row.nets { cells.append(.raw(try formatAmount(net, row.currency))) }
        lines.append(csvRow(cells))
    }
    return lines.joined(separator: "\r\n") + "\r\n"
}
