import Foundation
import XCTest
@testable import MoneyCore

/// Runs the shared JSON test vectors (packages/test-vectors/vectors), the same
/// files packages/core/test/vectors.test.ts runs. If the web and the iOS app
/// ever disagree about a cent, one of these fails.
private let vectorsDir: URL = URL(fileURLWithPath: #filePath)
    .deletingLastPathComponent() // MoneyCoreTests
    .deletingLastPathComponent() // Tests
    .deletingLastPathComponent() // MoneyCore
    .deletingLastPathComponent() // ios
    .deletingLastPathComponent() // apps
    .deletingLastPathComponent() // repository root
    .appendingPathComponent("packages/test-vectors/vectors")

private func loadVectors<T: Decodable>(_ file: String, as: T.Type = T.self) throws -> T {
    let data = try Data(contentsOf: vectorsDir.appendingPathComponent(file))
    return try JSONDecoder().decode(T.self, from: data)
}

/// Check that `run` returns `expect`, or throws a MoneyError with code `error`.
private func check<E: Equatable>(_ name: String, expect: E?, error: String?, file: StaticString = #filePath, line: UInt = #line, _ run: () throws -> E) {
    if let error {
        do {
            let value = try run()
            XCTFail("\(name): expected error \(error), got \(value)", file: file, line: line)
        } catch let thrown as MoneyError {
            XCTAssertEqual(thrown.code.rawValue, error, name, file: file, line: line)
        } catch {
            XCTFail("\(name): unexpected \(error)", file: file, line: line)
        }
        return
    }
    do {
        XCTAssertEqual(try run(), expect, name, file: file, line: line)
    } catch {
        XCTFail("\(name): threw \(error)", file: file, line: line)
    }
}

final class VectorTests: XCTestCase {
    func testMoney() throws {
        struct File: Decodable {
            struct Parse: Decodable { let name: String; let text: String; let currency: String; let expect: Minor?; let error: String? }
            struct Format: Decodable { let minor: Minor; let currency: String; let expect: String }
            struct Percent: Decodable { let name: String; let amount: Minor; let percent: String; let expect: Minor }
            let parse: [Parse]
            let format: [Format]
            let percentOf: [Percent]
        }
        let file = try loadVectors("money.json", as: File.self)
        XCTAssertFalse(file.parse.isEmpty)
        for c in file.parse { check("parse: \(c.name)", expect: c.expect, error: c.error) { try parseAmount(c.text, c.currency) } }
        for c in file.format { check("format: \(c.minor) \(c.currency)", expect: c.expect, error: nil) { try formatAmount(c.minor, c.currency) } }
        for c in file.percentOf { check("percentOf: \(c.name)", expect: c.expect, error: nil) { try percentOf(c.amount, c.percent) } }
    }

    func testAllocate() throws {
        struct File: Decodable {
            struct Case: Decodable { let name: String; let total: Minor; let weights: [Int]; let expect: [Minor]?; let error: String? }
            let cases: [Case]
        }
        let file = try loadVectors("allocate.json", as: File.self)
        XCTAssertFalse(file.cases.isEmpty)
        for c in file.cases { check(c.name, expect: c.expect, error: c.error) { try allocateInts(c.total, c.weights) } }
    }

    func testExpenses() throws {
        struct Expected: Decodable, Equatable { let total: Minor; let lines: [ExpenseLine] }
        struct File: Decodable {
            struct Case: Decodable { let name: String?; let input: ExpenseInput; let expect: Expected?; let error: String? }
            let cases: [Case]
        }
        let file = try loadVectors("expenses.json", as: File.self)
        XCTAssertFalse(file.cases.isEmpty)
        for (i, c) in file.cases.enumerated() {
            check(c.name ?? "case \(i)", expect: c.expect, error: c.error) {
                let result = try computeExpense(c.input)
                return Expected(total: result.total, lines: result.lines)
            }
        }
    }

    func testItemized() throws {
        struct File: Decodable {
            struct Case: Decodable { let name: String; let currency: String; let items: [Item]; let extras: [Extra]; let expect: ItemizedResult?; let error: String? }
            let cases: [Case]
        }
        let file = try loadVectors("itemized.json", as: File.self)
        XCTAssertFalse(file.cases.isEmpty)
        for c in file.cases { check(c.name, expect: c.expect, error: c.error) { try splitItemized(c.currency, c.items, c.extras) } }
    }

    func testBalances() throws {
        struct File: Decodable {
            struct Net: Decodable { let name: String; let entries: [LedgerEntry]; let expect: [Balance]?; let error: String? }
            struct Pairwise: Decodable { let name: String; let entries: [LedgerEntry]; let expect: [Transfer] }
            struct Simplify: Decodable { let name: String; let balances: [Balance]; let expect: [Transfer]?; let error: String? }
            let net: [Net]
            let pairwise: [Pairwise]
            let simplify: [Simplify]
        }
        let file = try loadVectors("balances.json", as: File.self)
        for c in file.net { check("net: \(c.name)", expect: c.expect, error: c.error) { try netBalances(c.entries) } }
        for c in file.pairwise { XCTAssertEqual(pairwiseDebts(c.entries), c.expect, "pairwise: \(c.name)") }
        for c in file.simplify { check("simplify: \(c.name)", expect: c.expect, error: c.error) { try simplifyDebts(c.balances) } }
    }

    func testRecurrence() throws {
        struct File: Decodable {
            struct Occurrence: Decodable { let name: String; let start: String; let `repeat`: Repeat; let n: Int; let expect: String?; let error: String? }
            struct Between: Decodable { let name: String; let start: String; let `repeat`: Repeat; let after: String; let until: String; let expect: [String] }
            let occurrence: [Occurrence]
            let between: [Between]
        }
        let file = try loadVectors("recurrence.json", as: File.self)
        for c in file.occurrence { check("occurrence: \(c.name)", expect: c.expect, error: c.error) { try occurrence(c.start, c.repeat, c.n) } }
        for c in file.between {
            check("between: \(c.name)", expect: c.expect, error: nil) { try occurrencesBetween(c.start, c.repeat, after: c.after, until: c.until) }
        }
    }

    func testCsv() throws {
        struct File: Decodable {
            struct Field: Decodable { let name: String; let value: String; let raw: Bool?; let expect: String }
            struct Export: Decodable { let name: String; let people: [String]; let rows: [ExportRow]; let expect: String }
            let field: [Field]
            let export: [Export]
        }
        let file = try loadVectors("csv.json", as: File.self)
        for c in file.field { XCTAssertEqual(csvField(c.value, raw: c.raw ?? false), c.expect, "field: \(c.name)") }
        for c in file.export { check("export: \(c.name)", expect: c.expect, error: nil) { try exportCsv(people: c.people, rows: c.rows) } }
    }
}

/// A few checks beyond the shared vectors: the invariants every split keeps.
final class InvariantTests: XCTestCase {
    func testEverySplitBalances() throws {
        let people = ["a", "b", "c", "d"]
        for total in ["0.01", "1.00", "10.00", "99.99", "1000.03"] {
            for split in [
                SplitSpec.equal(participants: people),
                .shares(shares: people.enumerated().map { UserShares(user: $0.element, shares: String($0.offset + 1)) }),
                .percent(shares: [UserPercent(user: "a", percent: "33.3333"), UserPercent(user: "b", percent: "33.3333"), UserPercent(user: "c", percent: "33.3334")]),
            ] {
                let result = try computeExpense(ExpenseInput(currency: "USD", total: total, payers: .list([UserAmount(user: "a", amount: total)]), split: split))
                XCTAssertEqual(result.lines.reduce(0) { $0 + $1.net }, 0)
                XCTAssertEqual(result.lines.reduce(0) { $0 + $1.owed }, result.total)
                XCTAssertEqual(result.lines.reduce(0) { $0 + $1.paid }, result.total)
            }
        }
    }

    func testExpenseInputRoundTripsThroughJson() throws {
        let input = ExpenseInput(
            currency: "EUR",
            total: nil,
            payers: .ownShare,
            split: .itemized(items: [Item(name: "Polvo", amount: "22.00", claims: [ItemClaim(user: "a"), ItemClaim(user: "b", weight: "2")])], extras: [Extra(kind: .tip, percent: "10")])
        )
        let data = try JSONEncoder().encode(input)
        XCTAssertEqual(try JSONDecoder().decode(ExpenseInput.self, from: data), input)
        let json = String(decoding: data, as: UTF8.self)
        XCTAssertTrue(json.contains("\"own_share\""))
        XCTAssertTrue(json.contains("\"kind\":\"itemized\""))
    }
}
