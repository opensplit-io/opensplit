# iPad and iPhone Duo

OpenSplit's iOS app becomes a real iPad app and fills the iPhone Duo's unfolded screen properly, with a list beside the open group, friend or activity on wide screens. Today it runs in a small iPhone-sized window on iPad, and on the unfolded Duo it is one stretched column. It ships as version 1.1, after Apple approves version 1.0.

_Size: L · Areas: Mobile, Tests, Infra · Risk: medium (The navigation change touches every main screen, and after an App Store release with iPad support Apple does not let us remove iPad again.)_

**What changes**

- On iPad and the unfolded iPhone Duo, your groups or friends stay in a list on the left while the open one shows on the right
- The iPad app turns to landscape and works side by side with other apps
- Folding or unfolding the iPhone Duo keeps you on the same screen, in the right layout
- The App Store page gets iPad and iPhone Duo screenshots

# iPad and iPhone Duo support (iOS version 1.1)

## Context
- The app is iPhone-only (`TARGETED_DEVICE_FAMILY: "1"`) and portrait-locked in [apps/ios/project.yml](apps/ios/project.yml). On iPad it runs in compatibility mode, which is where App Review's purchase bug came from.
- We already build with Xcode 27.2 and the iOS 27.2 SDK. On the iPhone Duo that means the app already fills the inner display (669 x 951 pt, about square), and the portrait lock is ignored there. The Duo reports the **phone idiom with a regular-width size class**, so all layout decisions must use size classes, never the device type.
- The UI is SwiftUI. [OpenSplitApp.swift](apps/ios/OpenSplit/App/OpenSplitApp.swift) has a 5-tab `TabView`, with one `NavigationStack` per tab and value routes (`Route.group / .friend / .expense`, `withRoutes()`). There is no `NavigationSplitView`, no size-class code, no `GeometryReader`, and no saved selection. Forms are presented through one global `.sheet(item: $app.sheet)`.
- No other chat has work in flight on these files.

## Approach
One adaptive layout, decided by `horizontalSizeClass`:
- **Compact width** (iPhones, folded Duo, narrow iPad multitasking): exactly today's layout.
- **Regular width** (iPad, unfolded Duo): two columns for Groups, Friends and Activity. The list is on the left and the open item on the right, and an expense pushes inside the right column.

```mermaid
flowchart LR
  T[TabView: Home, Groups, Friends, Activity, Account] --> SC{width}
  SC -- compact --> S[NavigationStack as today]
  SC -- regular --> V[NavigationSplitView]
  V --> L[List with selection bound to AppState]
  V --> D[Detail NavigationStack: group or friend, then expense]
```

The selection lives in `AppState` (for example `selectedGroup`, `selectedFriend`, `selectedActivity`). Folding or unfolding the Duo, or resizing an iPad window, therefore keeps the open item: `NavigationSplitView` collapses to a stack, and a stack expands to columns, around the same selection.

- **Home:** stays one column. On regular width, a readable maximum width and a two-column card grid for groups and friends. Tapping a card switches to the Groups or Friends tab with that item selected.
- **Account:** a single form with a readable maximum width.
- **Sheets:** add expense, settle up, receipt, new group and add friend use `.presentationSizing(.form)` on iPad, and `.page` for the receipt flow. The receipt flow's nested sheets and the document camera stay as they are.
- **Duo details:** no hard-coded screen widths and no symmetric padding that assumes equal left and right safe areas. Toolbar items use standard placements, so iOS can lay them out vertically on the Duo.

## Project settings ([apps/ios/project.yml](apps/ios/project.yml))
- App and widget: `TARGETED_DEVICE_FAMILY: "1,2"`.
- iPhone stays portrait. iPad gets all four orientations through `UISupportedInterfaceOrientations~ipad`. No `UIRequiresFullScreen`, so iPad multitasking works.
- Duo: opt in to the full inner-display experience, following Apple's "Preparing your app for iPhone Duo". Check the exact key and build setting in the Xcode 27.2 documentation while building, because I could not read Apple's page.
- `MARKETING_VERSION` "1.1", build 5 or later.

## Testing
- **UI tests:** add a `tab(_:)` helper, because iPad's top tab bar is not found through `app.tabBars`. Add one test that opens a group on a wide screen and checks the list and the detail are both visible. Run the full UI suite and `testTopUpOpensPurchaseSheet` on iPhone 17 Pro, iPad Pro 13-inch (M5) and the iPhone Duo simulator (both available in Xcode 27.2).
- **Duo poses:** use Xcode's Device Hub to check folded, unfolded and half-open, including folding while a group is open.
- **Physical iPhone Duo:** the user plugs it in, its identifier goes in `apps/ios/.signing/device.env`, and we install with [install-device.sh](apps/ios/scripts/install-device.sh) against https://opensplit.io. Then we check sign-in, a real receipt scan with the camera, fold and unfold during use, and the top-up sheet. We cancel the purchase rather than buy.

## Release
- Extend `testAppStoreScreenshots` so it runs on iPad Pro 13-inch and iPhone Duo, and upload those screenshots with the App Store Connect API helpers. 13-inch iPad screenshots are required. Duo screenshots add a badge and are said to become required from April 2027; I could not confirm this with Apple.
- Create version 1.1 in App Store Connect and submit it **only after 1.0 is approved**. Changing the app now would restart the current review.
- Web, Android and the server do not change.

## Out of scope
- A separate iPad-only design (a three-column layout or keyboard shortcuts beyond the defaults).
- Large or extra-large home-screen widgets.
- Android foldables.

## Steps

1. **Wait for Apple to approve version 1.0**
   Check `node $TMPDIR/asc-status.mjs` (rebuild helpers from apps/ios/.signing/asc.env if the scratch folder was cleaned). Do not upload new builds or touch version 1.0 metadata while it is WAITING_FOR_REVIEW or IN_REVIEW. Code work in steps 2-8 may start meanwhile on main, but nothing is submitted.
2. **Turn on iPad and Duo in project settings**
   apps/ios/project.yml: TARGETED_DEVICE_FAMILY "1,2" for OpenSplit and OpenSplitWidget; keep UISupportedInterfaceOrientations [Portrait] for iPhone, add UISupportedInterfaceOrientations~ipad with all four; no UIRequiresFullScreen; add the iPhone Duo full-display opt-in per Apple's 'Preparing your app for iPhone Duo' (verify the key in Xcode 27.2 docs); MARKETING_VERSION 1.1. Run xcodegen generate and build for iPad and Duo simulators.
3. **Remember the open group, friend and activity**
   AppState: add selectedGroup/selectedFriend/selectedActivity (Route? or String?) so selection survives size-class changes (fold/unfold, iPad resize). Update places that set selectedTab after creating a group or friend (PeopleViews.swift lines ~73,123,181) and deep links in OpenSplitApp.handle(_:) to also set the selection.
4. **Show list and detail side by side on wide screens**
   Add an AdaptiveSplit view: when horizontalSizeClass == .regular, NavigationSplitView { list with List(selection:) bound to AppState } detail: { NavigationStack { GroupDetailView / FriendDetailView / activity target }.withRoutes() } with a placeholder when nothing is selected; when compact, today's NavigationStack. Use it in MainTabs for Groups, Friends and Activity (TabViews.swift GroupsView, FriendsView, ActivityView keep NavigationLink(value:) so both modes work). ExpenseDetailView keeps pushing inside the detail column.
5. **Make Home and Account fit wide screens**
   HomeView (TabViews.swift): on regular width use a readable max width (~720pt) and a two-column LazyVGrid for groups and friends; tapping selects the item and switches tab. AccountView and SignInView: readable max width (~560pt) centered; check testSignInButtonsMatchWeb still holds. ToastView (Components.swift:71): replace the fixed .padding(.bottom, 90) with a placement that works with iPad's top tab bar and the Duo.
6. **Size forms and receipt screens for iPad**
   OpenSplitApp.swift global sheet: .presentationSizing(.form) for addExpense/editExpense/settleUp/newGroup/addFriend/invite, .page for receipt. Check ExpenseFormView fixed field widths (110/90) and ReceiptView (80/110, QR 220) look right; confirmationDialogs on GroupDetailView/FriendAndExpenseViews/TabViews get a source so iPad popovers anchor correctly. Remove any symmetric safe-area padding assumptions for the Duo.
7. **Update tests and add wide-screen checks**
   OpenSplitUITests: add tab(_:) helper (finds the tab via app.tabBars or app.buttons) and use it everywhere instead of app.tabBars.buttons; add testWideScreenShowsListAndDetail (open Japan trip, assert the Groups list and group detail are both visible on regular width). Run unit tests plus the UI suite (with the local dev server) on iPhone 17 Pro, iPad Pro 13-inch (M5) and iPhone Duo simulators, including testTopUpOpensPurchaseSheet. Check Duo poses in Device Hub, folding with a group open.
8. **Test on your physical iPhone Duo**
   User connects the Duo; read its UDID with xcrun devicectl list devices, put it in apps/ios/.signing/device.env (OPENSPLIT_DEVICE), install with ./scripts/install-device.sh "" https://opensplit.io. Check sign-in, a camera receipt scan, fold/unfold mid-flow keeping the open group, and the top-up sheet (cancel, do not buy). Note any issues and fix before release.
9. **Make iPad and Duo App Store screenshots**
   Run testAppStoreScreenshots on iPad Pro 13-inch (M5) and iPhone Duo simulators with the demo data; check the images, then upload them to a new version 1.1 in App Store Connect via the ASC API helpers (iPad 13-inch display type, plus the Duo display type).
10. **Build and submit version 1.1**
   After 1.0 is approved: commit (with trailers), sync GitHub, archive from $TMPDIR/rewrite/apps/ios with CURRENT_PROJECT_VERSION=5 and MARKETING_VERSION 1.1, upload, attach to version 1.1 with release notes 'Now on iPad and iPhone Duo', submit for review, and report status. Keep store text free of price words.
