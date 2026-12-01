# OpenSplit UI tests (simulator)

End-to-end flows that tap through the app in the iOS simulator against the
local dev server. They are not part of the normal test run.

Before you run them:

1. Start the dev server (`apps/web`, port 5173). For AI receipt reading, put
   `BRIDGE_API_KEY` in the repository's `.env`; `apps/web/vite.config.ts`
   passes it to the local API.
2. Create a group named "Japan trip" for the demo user "Demo", with Sara, Ray,
   Kevin and Chad (the web app's demo sign-in, or `POST /api/groups`).
3. Add a receipt photo to the simulator's library:
   `xcrun simctl addmedia <udid> receipt.jpg`

Run:

```sh
cd apps/ios && xcodegen generate
TEST_RUNNER_SHOT_DIR=/tmp/shots xcodebuild -project OpenSplit.xcodeproj \
  -scheme OpenSplitUITests -destination 'platform=iOS Simulator,name=iPhone 17' \
  CODE_SIGN_IDENTITY="-" CODE_SIGN_STYLE=Manual DEVELOPMENT_TEAM="" test
```

`TEST_RUNNER_SHOT_DIR` (optional) saves a screenshot of each step.
