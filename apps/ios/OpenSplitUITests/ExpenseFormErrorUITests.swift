import XCTest

/// Errors in the expense form show at the field that caused them, not at the
/// bottom of the form. Needs the dev server on http://localhost:5173.
/// Screenshots go to SHOT_DIR when it is set.
final class ExpenseFormErrorUITests: XCTestCase {
    private var app: XCUIApplication!

    override func setUp() {
        continueAfterFailure = false
        app = XCUIApplication()
        app.launch()
    }

    private func shot(_ name: String) {
        let png = XCUIScreen.main.screenshot().pngRepresentation
        let attachment = XCTAttachment(data: png, uniformTypeIdentifier: "public.png")
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        if let dir = ProcessInfo.processInfo.environment["SHOT_DIR"] {
            try? png.write(to: URL(fileURLWithPath: dir).appendingPathComponent("\(name).png"))
        }
    }

    func testEmptyAmountShowsAtTheAmountField() throws {
        let demo = app.buttons["Demo sign-in"]
        if demo.waitForExistence(timeout: 8) { demo.tap() }
        let add = app.buttons["Add expense"].firstMatch
        XCTAssertTrue(add.waitForExistence(timeout: 15), "signed in")
        add.tap()

        let description = app.textFields["Description"]
        XCTAssertTrue(description.waitForExistence(timeout: 10), "expense form open")
        description.tap()
        description.typeText("Coffee")
        app.navigationBars.buttons["Save"].tap()

        // The message is plain words, under the amount, and the amount field is on screen.
        let message = app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'Enter an amount above zero.'")).firstMatch
        XCTAssertTrue(message.waitForExistence(timeout: 5), "amount error shown")
        let amount = app.textFields["Amount"]
        XCTAssertTrue(amount.isHittable, "amount field scrolled into view")
        XCTAssertLessThan(message.frame.minY - amount.frame.maxY, 200, "error is near the amount field")
        shot("expense-amount-error")

        // Fixing the amount clears the error.
        amount.tap()
        amount.typeText("4.50")
        let gone = NSPredicate(format: "exists == false")
        expectation(for: gone, evaluatedWith: message)
        waitForExpectations(timeout: 5)
    }
}
