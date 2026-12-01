import MoneyCore
import XCTest
@testable import OpenSplit

/// Tests for the app's own logic (the money math is tested in MoneyCore).
final class AppLogicTests: XCTestCase {
    private func item(_ kind: String, actor: String = "a", data: JSONValue, group: String? = nil, subject: String? = nil) throws -> ActivityItem {
        let json: JSONValue = [
            "id": "x", "kind": .string(kind), "groupId": group.json, "subjectId": subject.json,
            "actor": ["id": .string(actor), "name": actor == "me" ? "Me" : "Ana Lopes"],
            "data": data, "createdAt": 1_700_000_000_000, "read": false,
        ]
        return try json.decode(ActivityItem.self)
    }

    func testActivityTextMatchesTheWeb() throws {
        let names: (String) -> String? = { ["b": "Ben"][$0] }
        let added = try item("expense_added", data: ["description": "Dinner", "currency": "USD", "nets": ["me": -1500]], group: "g")
        let line = ActivityText.line(added, me: "me", names: names, groups: ["g": "Lisbon"])
        XCTAssertEqual(line.text, "Ana Lopes added \"Dinner\" in \"Lisbon\".")
        XCTAssertEqual(line.tone, .owe)
        XCTAssertTrue(line.detail?.hasPrefix("You owe") == true)

        let payment = try item("payment_added", actor: "me", data: ["currency": "USD", "total": 2000, "from": "me", "to": "b"])
        XCTAssertEqual(ActivityText.line(payment, me: "me", names: names, groups: [:]).text, "You recorded a payment: You paid Ben $20.00.")

        let reminder = try item("reminder_sent", data: [:], subject: "me")
        XCTAssertEqual(ActivityText.line(reminder, me: "me", names: names, groups: [:]).text, "Ana Lopes sent you a reminder to settle up.")
    }

    func testPaymentLinksOnlyForAppsThatTakeTheCurrency() {
        let handles = PaymentHandles(venmo: "@ana-l", paypal: "analopes", cashapp: nil, revolut: "ana", upi: nil, monzo: "ana")
        let usd = PaymentLinks.links(handles, value: "12.50", currency: "USD", note: "OpenSplit settle up")
        XCTAssertEqual(usd.map(\.app), ["venmo", "paypal", "revolut"])
        XCTAssertEqual(usd[0].appURL?.absoluteString, "venmo://paycharge?txn=pay&recipients=ana-l&amount=12.50&note=OpenSplit%20settle%20up")
        XCTAssertEqual(usd[1].webURL.absoluteString, "https://paypal.me/analopes/12.50USD")
        let gbp = PaymentLinks.links(handles, value: "5.00", currency: "GBP", note: "x")
        XCTAssertEqual(gbp.map(\.app), ["paypal", "revolut", "monzo"])
    }

    func testCategoryGuessMatchesTheWeb() {
        XCTAssertEqual(Categories.guess("Dinner at Joe's"), "dining")
        XCTAssertEqual(Categories.guess("uber home"), "taxi")
        XCTAssertEqual(Categories.guess("Groceries"), "groceries")
        XCTAssertEqual(Categories.guess("Something else"), "general")
    }

    func testExpenseInputGoesOutAsTheAPIExpects() throws {
        let input = ExpenseInput(currency: "USD", total: "10.00", payers: .list([UserAmount(user: "a", amount: "10.00")]), split: .equal(participants: ["a", "b"]))
        let json = try JSONValue(encoding: input)
        XCTAssertEqual(json["split"]?["kind"]?.string, "equal")
        XCTAssertEqual(json["payers"]?.array?.first?["user"]?.string, "a")
        XCTAssertNil(try JSONValue(encoding: ExpenseInput(currency: "USD", total: nil, payers: .ownShare, split: .equal(participants: ["a"])))["total"])
    }

    func testAmountsFormatWithTheCurrencyExponent() {
        XCTAssertEqual(Format.plain(1234, "USD"), "12.34")
        XCTAssertEqual(Format.plain(1234, "JPY"), "1234")
        XCTAssertEqual(Format.plain(1234, "KWD"), "1.234")
        XCTAssertEqual(Format.cleanAmount(" 12,50 "), "12.50")
    }

    func testDictationKeepsWhatWasSaidBeforeAPause() {
        var merger = DictationMerger(base: "Kevin had a beer,")
        // Partial results revise the utterance in progress.
        _ = merger.update("Sara", finished: false)
        _ = merger.update("Sara had oolong", finished: false)
        XCTAssertEqual(merger.update("Sara had oolong tea", finished: false), "Kevin had a beer, Sara had oolong tea")
        // A pause ends the utterance; the next one starts from empty.
        _ = merger.update("Sara had oolong tea.", finished: true)
        XCTAssertEqual(merger.update("Ray", finished: false), "Kevin had a beer, Sara had oolong tea. Ray")
        XCTAssertEqual(merger.update("Ray had oil noodles", finished: true), "Kevin had a beer, Sara had oolong tea. Ray had oil noodles")
    }

    func testDictationKeepsTextWhenTheRecognizerRestartsWithoutSaying() {
        var merger = DictationMerger(base: "")
        _ = merger.update("Sara had oolong tea and Ray had the noodles", finished: false)
        // No end signal, but the transcript starts over: keep the old words.
        XCTAssertEqual(merger.update("Kevin", finished: false), "Sara had oolong tea and Ray had the noodles Kevin")
        XCTAssertEqual(merger.update("Kevin had a beer", finished: false), "Sara had oolong tea and Ray had the noodles Kevin had a beer")
    }

    func testDictationDropsARepeatOfTheLastUtterance() {
        var merger = DictationMerger(base: "")
        _ = merger.update("Sara had tea.", finished: true)
        // Some recognizers send the finished words again before the new ones.
        XCTAssertEqual(merger.update("Sara had tea.", finished: false), "Sara had tea.")
        XCTAssertEqual(merger.update("Sara had tea. Ray had noodles", finished: false), "Sara had tea. Ray had noodles")
    }

    func testClientIdsMatchTheAPIPattern() {
        let id = newClientId()
        XCTAssertNotNil(id.range(of: "^[0-9a-z]{16,40}$", options: .regularExpression))
    }
}
