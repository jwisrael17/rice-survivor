# Rice Survivor — Second Course

A Firebase-hosted fantasy companion for the fan-created Rice University Survivor game.

## Run locally

```bash
node server.js
```

Visit `http://localhost:4173`. Google authentication should be tested in a normal Safari or Chrome window rather than an embedded preview browser.

## Contestants

The 18 castaway records are in `contestants.js`. Portraits should be placed in `assets/contestants`. See `CONTESTANTS.md` for the exact format and an example.

## Scoring

All point categories live in `scoring.js` (`SCORING_RULES`). The homepage table, the create-league form, the commissioner form, the league page, and the site admin page are all generated from that list, so change a category there and nowhere else. If you add or rename one, update the matching key list in `firestore.rules` too; `npm test` fails if the two disagree. Leagues saved with older key names are still read correctly.

## Tests

```bash
npm test
```

This checks the scoring logic, checks that every browser script parses (a single syntax error stops a whole page from loading), and checks that `firestore.rules` matches `scoring.js`. No install is needed; it uses Node's built-in test runner.

## Administration

- `/admin.html?code=ABC123` is a league-specific commissioner dashboard. The league's creator can update scoring rules, season status, and team totals.
- `/site-admin.html` is the PIN-protected, site-wide dashboard. It shows every league and records official tribal results.

The site-wide PIN is verified by the `unlockSiteAdmin` Cloud Function. Successful verification creates a one-hour server-issued session. Firestore rules require that active session for all tribal-result writes.

## Deploy

Install the function dependencies once:

```bash
cd functions
npm install
cd ..
```

Sign in and save the administration PIN in Firebase Secret Manager:

```bash
firebase login
firebase functions:secrets:set ADMIN_PIN
```

Enter `6767` when prompted. Then deploy:

```bash
firebase deploy --only functions,firestore:rules,hosting
```

Cloud Functions deployment may require the Firebase project to use the Blaze billing plan.
