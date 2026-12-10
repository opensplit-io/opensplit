import XCTest

extension XCUIApplication {
    /// A tab by its title. iPhones show a bottom tab bar; iPad (and other
    /// regular-width layouts) show the tabs at the top, where they are plain
    /// buttons rather than a tab bar.
    func tab(_ title: String) -> XCUIElement {
        let bar = tabBars.buttons[title]
        if bar.exists { return bar }
        let top = buttons.matching(NSPredicate(format: "label == %@", title)).firstMatch
        return top.exists ? top : bar
    }

    /// Wait until the tab exists in either form.
    func waitForTab(_ title: String, timeout: TimeInterval) -> XCUIElement {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            let element = tab(title)
            if element.exists { return element }
            Thread.sleep(forTimeInterval: 0.5)
        }
        return tab(title)
    }

    /// True when the app shows lists beside their detail (iPad, the unfolded
    /// iPhone Duo held sideways): the same 500 pt rule as the app.
    var isWide: Bool { windows.firstMatch.frame.width >= 500 }
}
