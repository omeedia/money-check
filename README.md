# Money check

A one-screen daily money check for a household, added to the iPhone Home Screen like an app. It shows whether things are OK, what's left to spend, one thing to do today and one piece of good news.

**No numbers, email addresses or keys live in this repository.** They stay in one private Google Sheet.

## How it works
1. **Data:** each morning a small summary is written to cell A1 of the Sheet's `Data` tab.
2. **Service** (`script/`): a Google Apps Script attached to that Sheet. It emails a 6-digit code to people listed in the `Access` tab, then hands the summary only to phones that signed in. Each person also gets their own row from the `Personal` tab, never anyone else's. Whoever owns the Sheet can read every row. Google limits it to that one Sheet, sending email and reaching the push services listed in `appsscript.json`.
3. **App** (repo root, served by GitHub Pages): the screen itself. It keeps the last summary on the phone so it opens offline, and clears it on sign-out.

## Decisions
The app can ask open questions, one at a time, each with a few choices and "Let's talk about it".
- The `Decisions` tab says who may see each one (`For`). Nobody else's phone ever receives it.
- When a question is for two people, neither phone shows what the other chose, only whether you agree, are waiting or should talk.
- People can write a reply of up to 600 characters. It's stored as plain text, shown only on their own phone and in the Sheet, and `Box hint` says who can read it.
- An answer is only recorded, in the `Answers` tab. The service never acts on it.
- Decision text stays in the Sheet, never in this repository.

## Notes
Anyone signed in can send a short note, such as news about money on its way. It's stored as plain text in the `Notes` tab (20 a day per person, 600 characters), and the writer sees when it was received and read. Nobody else's phone gets it. `Note hint` in `Access` says who can read it. The service never acts on a note.

## Alerts
Notifications use standard Web Push, on iPhones with iOS 16.4 or later once the app is on the Home Screen.
- A person is offered them only when `Access` has `yes` under `Alerts`. They turn them on per phone, and that sends one test alert.
- `sendAlerts` runs once each morning. Each person gets at most one alert, about open questions they haven't answered and rows in the `Alerts` tab with their address. Each item is sent once. Nothing new means no alert.
- The words are fixed and generic: no amounts, names or question text on a lock screen.
- The signing key is made by the service on first use and stays in Script Properties. Deleting it (`vapid`) means everyone has to turn alerts on again.
- Messages are encrypted for each phone. The service can only contact Apple's and Google's push services.

## Sign-in rules
- A code works once, for 10 minutes, only on the phone that asked for it, with 5 tries.
- 3 emails per person in 10 minutes, 8 a day.
- A phone signs out after 90 days without use.
- **Sign out a lost phone:** delete its row in the `Devices` tab. **Remove a person:** delete their row in `Access`. Both take effect the next time that phone connects. Until then it can still show the last summary it saved.

## Setup
1. Make a Google Sheet with tabs `Data`, `Personal` (Email, Summary), `Decisions` (ID, For, Version, Status, Decision), `Answers` (ID, Email, Version, Choice, When, Note), `Access` (Email, Name, Send codes to, Box hint, Alerts, Note hint), `Notes` (ID, Email, When, Note, Status), `Devices` (Key, Email, Added, Last used, Expires, Alerts) and `Alerts` (ID, For, Kind).
2. In the Sheet: **Extensions > Apps Script**. Paste `script/Code.gs`. In **Project Settings**, turn on "Show appsscript.json", then paste `script/appsscript.json`.
3. **Deploy > New deployment > Web app**. Execute as: *Me*. Who has access: *Anyone* (the code sign-in is what protects the data). Approve the three permissions.
4. In the script editor: **Triggers > Add trigger**, `sendAlerts`, head deployment, time-driven, day timer, 8am to 9am.
5. Put the web app address in `config.js`.
6. **Settings > Pages**: deploy from `main`, root folder.

After changing `Code.gs`, use **Deploy > Manage deployments > Edit > New version**, so the address stays the same. After changing app files, raise `V` in `sw.js`.

## Tests
`node --test` runs the real `Code.gs` against stand-ins for Google's services.

Font: Figtree, SIL Open Font License (`figtree-LICENSE.txt`).
