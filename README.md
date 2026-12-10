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

## How a season runs

1. **Preseason.** Players join leagues and pick a roster (the commissioner sets the size, 1 to 10) and a Sole Survivor pick. Two teams can pick the same castaway.
2. **Lock rosters** on `/site-admin.html` before the first episode. This applies to every league, and Firestore rules enforce it.
3. **Each week:** open boot predictions for the next tribal number, close them before the vote is revealed, then record the full tribal result. Saving the result for the open tribal closes its predictions automatically.
4. **Scoring is automatic.** `game-engine.js` turns the tribal results and each team's picks into points, using that league's point values. Castaways stop scoring once they leave the game. Commissioners can still add a manual adjustment (bonus or penalty) on top.
5. **Finale:** record a result with the Sole Survivor. Correct winner picks score then.

Castaway `id`s in `contestants.js` are what rosters, predictions and results store, so **never renumber them** once rosters are open.

## Tests

```bash
npm test
```

This checks the scoring logic and the scoring engine, checks that every browser script parses (a single syntax error stops a whole page from loading), and checks that `firestore.rules` matches `scoring.js`. No install is needed; it uses Node's built-in test runner.

Firestore security rules have their own tests, run against the Firestore emulator (needs Java; installs its own dependencies into `tests/rules` on first run):

```bash
npm run test:rules
```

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
