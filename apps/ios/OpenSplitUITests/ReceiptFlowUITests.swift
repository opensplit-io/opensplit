import XCTest

/// Drives the receipt flow in the simulator against the local dev server:
/// demo sign-in, open a group, split a receipt, choose a photo from the
/// library, let the AI read it, then say who had what.
///
/// Needs: the dev server on http://localhost:5173 with an AI key, a group named
/// "Japan trip" for the "Demo" user, and a receipt photo in the simulator's
/// library (`xcrun simctl addmedia`). Screenshots go to TEST_RUNNER_SHOT_DIR
/// when it is set.
final class ReceiptFlowUITests: XCTestCase {
    private var app: XCUIApplication!
    private var shots = 0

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
            shots += 1
            try? png.write(to: URL(fileURLWithPath: dir).appendingPathComponent(String(format: "%02d-%@.png", shots, name)))
        }
    }

    /// The sign-in card: Apple, Google and passkey buttons drawn like the web's.
    /// Needs a signed-out app (`xcrun simctl keychain <udid> reset`).
    func testSignInButtonsMatchWeb() throws {
        // The notification prompt is a system alert: dismiss it so it does not cover the card.
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let dontAllow = springboard.buttons["Don’t Allow"]
        if dontAllow.waitForExistence(timeout: 5) { dontAllow.tap() }

        let apple = app.buttons["Continue with Apple"]
        let google = app.buttons["Continue with Google"]
        XCTAssertTrue(apple.waitForExistence(timeout: 10), "signed out, sign-in card shown")
        XCTAssertTrue(google.exists)
        // A build that talks to a dev server cannot use passkeys (iOS links them to
        // opensplit.io only): it shows a notice instead of the passkey buttons.
        let notice = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Passkeys only work'")).firstMatch
        XCTAssertTrue(notice.exists, "passkey notice on a dev-server build")
        XCTAssertFalse(app.buttons["Sign in with a passkey"].exists)
        shot("sign-in")
        // Web: every sign-in button is 48 tall and full width.
        for button in [apple, google] {
            XCTAssertEqual(button.frame.height, 48, accuracy: 1, "\(button.label) height")
            XCTAssertEqual(button.frame.width, apple.frame.width, accuracy: 1, "\(button.label) width")
        }
    }

    /// App Store screenshots: home, the Japan trip group, a receipt being split,
    /// balances. Run on an iPhone 17 Pro Max (6.9") with seeded demo data.
    func testAppStoreScreenshots() throws {
        addUIInterruptionMonitor(withDescription: "notifications") { alert in
            let no = alert.buttons["Don’t Allow"]
            if no.exists { no.tap(); return true }
            return false
        }
        // A demo user with only the seeded Japan trip (name "Dan P").
        let demo = app.buttons["Demo sign-in"]
        if demo.waitForExistence(timeout: 8) {
            let name = app.textFields["Name"]
            if name.exists {
                name.tap()
                name.press(forDuration: 1.2)
                if app.menuItems["Select All"].waitForExistence(timeout: 2) { app.menuItems["Select All"].tap() }
                name.typeText("Dan P")
            }
            demo.tap()
        }
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let dontAllow = springboard.buttons["Don’t Allow"]
        if dontAllow.waitForExistence(timeout: 4) { dontAllow.tap() }

        let home = app.waitForTab("Home", timeout: 15)
        XCTAssertTrue(home.exists)
        home.tap()
        sleep(2)
        shot("appstore-1-home")

        app.tab("Groups").tap()
        sleep(1)
        // Other tabs keep their screens loaded: tap the row that is on screen.
        let rows = app.staticTexts.matching(NSPredicate(format: "label == 'Japan trip'"))
        XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 10))
        let group = rows.allElementsBoundByIndex.first(where: \.isHittable) ?? rows.firstMatch
        group.tap()
        // The oldest expense: off screen on short displays (the upright iPhone Duo).
        let ramen = app.staticTexts["Ramen at Ichiran"]
        if !ramen.waitForExistence(timeout: 6) {
            for _ in 0..<4 where !ramen.exists { app.swipeUp() }
            XCTAssertTrue(ramen.exists, "group expenses")
            for _ in 0..<4 { app.swipeDown() }
        }
        sleep(1)
        shot("appstore-2-group")

        let receipt = app.buttons.matching(NSPredicate(format: "label CONTAINS 'Izakaya Kitsune'")).firstMatch
        XCTAssertTrue(receipt.waitForExistence(timeout: 10), "receipt being split")
        receipt.tap()
        XCTAssertTrue(app.staticTexts["Oolong tea"].waitForExistence(timeout: 10))
        sleep(1)
        shot("appstore-3-receipt")
        app.buttons["Close"].firstMatch.tap()

        let balances = app.buttons["Balances"].firstMatch
        XCTAssertTrue(balances.waitForExistence(timeout: 10))
        balances.tap()
        sleep(1)
        shot("appstore-4-balances")
    }

    /// The receipt credits top-up in the Account tab: the App Review screenshot
    /// for the in-app purchase.
    func testReceiptCreditsTopUp() throws {
        let demo = app.buttons["Demo sign-in"]
        if demo.waitForExistence(timeout: 8) { demo.tap() }
        let account = app.waitForTab("Account", timeout: 15)
        XCTAssertTrue(account.exists)
        account.tap()
        let topUp = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Top up'")).firstMatch
        for _ in 0..<8 where !topUp.exists || !topUp.isHittable { app.swipeUp() }
        XCTAssertTrue(topUp.waitForExistence(timeout: 10), "top-up button")
        // Bring the section header into view too.
        app.swipeDown()
        if !topUp.isHittable { app.swipeUp() }
        shot("receipt-credits")
    }

    /// Tapping "Top up" opens the App Store purchase sheet (local StoreKit
    /// configuration). App Review hit a hang here on an iPad, where this
    /// iPhone app runs in compatibility mode: run this on an iPad simulator too.
    func testTopUpOpensPurchaseSheet() throws {
        let demo = app.buttons["Demo sign-in"]
        if demo.waitForExistence(timeout: 8) { demo.tap() }
        let account = app.waitForTab("Account", timeout: 15)
        XCTAssertTrue(account.exists)
        account.tap()
        let topUp = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Top up'")).firstMatch
        for _ in 0..<8 where !topUp.exists || !topUp.isHittable { app.swipeUp() }
        XCTAssertTrue(topUp.waitForExistence(timeout: 10), "top-up button")
        // The local StoreKit price shows once the product loaded.
        XCTAssertTrue(app.staticTexts["$19.99"].exists || app.staticTexts["$20.00"].waitForExistence(timeout: 10), "App Store price")
        topUp.tap()
        // StoreKit now shows its own system sheet (or, with no Apple Account on
        // the simulator, "Sign in to Apple Account"). XCUITest cannot read that
        // system sheet, and on iPad it is a small alert that leaves the app
        // reachable, so check the app handed over without an error. The
        // screenshot shows the sheet.
        Thread.sleep(forTimeInterval: 4)
        shot("purchase-sheet")
        let failure = NSPredicate(format: "label CONTAINS[c] 'not available' OR label CONTAINS[c] 'offline' OR label CONTAINS[c] 'went wrong'")
        XCTAssertFalse(app.staticTexts.matching(failure).firstMatch.exists, "no purchase error")
    }

    /// On a wide screen (iPad, the unfolded iPhone Duo) the Groups list stays on
    /// the left while the chosen group shows on the right, and an expense opens
    /// in the right column. On a narrow screen it is skipped.
    func testWideScreenShowsListAndDetail() throws {
        let demo = app.buttons["Demo sign-in"]
        if demo.waitForExistence(timeout: 8) { demo.tap() }
        let groupsTab = app.waitForTab("Groups", timeout: 15)
        XCTAssertTrue(groupsTab.exists)
        // The unfolded iPhone Duo is phone-width upright and wide sideways; an
        // iPhone stays portrait (its lock holds), so it skips.
        if !app.isWide {
            XCUIDevice.shared.orientation = .landscapeLeft
            sleep(2)
        }
        defer { XCUIDevice.shared.orientation = .portrait }
        try XCTSkipUnless(app.isWide, "needs a window at least 500 pt wide (window \(app.windows.firstMatch.frame))")
        app.waitForTab("Groups", timeout: 5).tap()
        let empty = app.staticTexts["Choose a group"].waitForExistence(timeout: 10)
        shot("wide-groups-tab")
        XCTAssertTrue(empty, "empty detail column")
        let row = app.staticTexts["Japan trip"].firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 10))
        row.tap()
        // The group's expenses show, and the list row is still there beside them.
        XCTAssertTrue(app.staticTexts["Ramen at Ichiran"].waitForExistence(timeout: 10), "group detail")
        // "Japan trip" is both the list row (left) and the group's title (right).
        let names = app.staticTexts.matching(NSPredicate(format: "label == 'Japan trip'")).allElementsBoundByIndex
        let listX = names.map(\.frame.midX).min() ?? .infinity
        let detailX = app.staticTexts["Ramen at Ichiran"].frame.midX
        XCTAssertLessThan(listX, detailX, "list on the left, detail on the right")
        shot("wide-group")
        app.staticTexts["Ramen at Ichiran"].tap()
        XCTAssertTrue(app.staticTexts["WHO PAID AND WHO OWES"].waitForExistence(timeout: 10)
            || app.staticTexts["Who paid and who owes"].waitForExistence(timeout: 2), "expense in the right column")
        let stillListed = app.staticTexts.matching(NSPredicate(format: "label == 'Japan trip'")).allElementsBoundByIndex
        XCTAssertLessThan(stillListed.map(\.frame.midX).min() ?? .infinity, app.windows.firstMatch.frame.midX, "list still visible on the left")
        shot("wide-expense")
    }

    /// "Settle up" and "Split a receipt" sit side by side at the same size.
    func testGroupHeaderButtonsMatch() throws {
        let demo = app.buttons["Demo sign-in"]
        if demo.waitForExistence(timeout: 8) { demo.tap() }
        let groupsTab = app.waitForTab("Groups", timeout: 15)
        XCTAssertTrue(groupsTab.exists)
        groupsTab.tap()
        let group = app.staticTexts["Japan trip"].firstMatch
        XCTAssertTrue(group.waitForExistence(timeout: 10))
        group.tap()
        let settle = app.buttons["Settle up"]
        let split = app.buttons["Split a receipt"]
        XCTAssertTrue(settle.waitForExistence(timeout: 10) && split.exists)
        shot("group-header")
        XCTAssertEqual(settle.frame.height, split.frame.height, accuracy: 1, "same height")
        XCTAssertEqual(settle.frame.width, split.frame.width, accuracy: 2, "same width")
    }

    func testChoosePhotoReadAndAssign() throws {
        // Sign in (demo) unless already signed in.
        let demo = app.buttons["Demo sign-in"]
        if demo.waitForExistence(timeout: 8) {
            demo.tap()
        }
        let groupsTab = app.waitForTab("Groups", timeout: 15)
        XCTAssertTrue(groupsTab.exists, "signed in")
        groupsTab.tap()

        let group = app.staticTexts["Japan trip"].firstMatch
        XCTAssertTrue(group.waitForExistence(timeout: 10), "Japan trip group listed")
        group.tap()

        let split = app.buttons["Split a receipt"]
        XCTAssertTrue(split.waitForExistence(timeout: 10))
        split.tap()

        let choose = app.buttons["Choose a photo"]
        XCTAssertTrue(choose.waitForExistence(timeout: 10), "receipt sheet open")
        shot("receipt-empty")
        choose.tap()

        // The system photo picker runs out of process; its images are still reachable.
        // The newest photo (the receipt added with simctl addmedia) has today's date in its label.
        let photos = app.images.matching(NSPredicate(format: "label BEGINSWITH 'Photo'"))
        XCTAssertTrue(photos.firstMatch.waitForExistence(timeout: 15), "photo picker shows the library")
        let month = Date().formatted(.dateTime.month(.wide))
        let today = app.images.matching(NSPredicate(format: "label BEGINSWITH 'Photo' AND label CONTAINS %@", month)).firstMatch
        shot("photo-picker")
        // The picker's grid lives in another process, so XCTest calls it "not hittable": tap its position.
        (today.exists ? today : photos.firstMatch).coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()

        // Something must happen right away: a status line, then the items.
        let status = app.staticTexts["photoStatus"]
        XCTAssertTrue(status.waitForExistence(timeout: 10))
        shot("after-choosing")

        // The first AI action asks before anything goes to the AI (App Review 5.1.2(i)).
        let consent = app.alerts["Let AI read your receipts?"]
        if consent.waitForExistence(timeout: 20) {
            shot("ai-consent")
            consent.buttons["Allow"].tap()
        }

        let ramen = app.staticTexts.matching(NSPredicate(format: "label CONTAINS[c] 'ramen'")).firstMatch
        XCTAssertTrue(ramen.waitForExistence(timeout: 120), "the AI read the items (status: \(status.label))")
        shot("items-read")

        // Say who had what (typed here; Dictate needs a real microphone).
        // A multi-line TextField can show up as a text field or a text view: match either.
        let words = app.descendants(matching: .any).matching(identifier: "assignWords").firstMatch
        for _ in 0..<10 where !words.exists || !words.isHittable { app.swipeUp() }
        XCTAssertTrue(words.waitForExistence(timeout: 10), "who-had-what field")
        XCTAssertTrue(app.buttons["dictate"].exists, "Dictate button")
        shot("who-had-what")
        words.tap()
        words.typeText("Sara had the ramen, Ray had the oolong tea, Kevin had the beer, Chad had the hot potato, and I had the yuzu cocktail")
        app.buttons["Assign"].tap()

        let claimed = app.staticTexts["Everything is claimed."].firstMatch
        let claimedText = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Everything is claimed'")).firstMatch
        XCTAssertTrue(claimedText.waitForExistence(timeout: 90) || claimed.exists, "every item has someone")
        app.swipeDown()
        shot("assigned")
    }
}
