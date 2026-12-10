// Firestore security rules tests. Run with `npm run test:rules` from the repo
// root (needs Java; the first run downloads the Firestore emulator).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, beforeEach, describe, test } from "node:test";
import { assertFails, assertSucceeds, initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { deleteDoc, deleteField, doc, getDoc, setDoc, updateDoc } from "firebase/firestore";

const rules = readFileSync(new URL("../../firestore.rules", import.meta.url), "utf8");
const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8080").split(":");
let env;

const allRules = {
  correctBoot: 3, individualImmunity: 3, tribalImmunity: 2, firemaking: 3, journey: 2, idolFound: 2,
  idolPlayed: 1, idolSuccess: 2, surviveVote: 1, correctVote: 1, makeMerge: 3, soleSurvivor: 12,
};

const as = (uid) => env.authenticatedContext(uid).firestore();
const seed = (fn) => env.withSecurityRulesDisabled((context) => fn(context.firestore()));
const member = (uid, extra = {}) => ({ uid, playerName: uid, email: "", teamName: `Team ${uid}`, points: 0, ...extra });

before(async () => {
  env = await initializeTestEnvironment({ projectId: "demo-rice-survivor", firestore: { rules, host, port: Number(port) } });
});
after(() => env?.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await seed(async (db) => {
    await setDoc(doc(db, "leagues/ABCDEF"), { code: "ABCDEF", name: "L", commissionerUid: "boss", status: "Preseason", scoringRules: allRules, rosterSize: 3 });
    await setDoc(doc(db, "leagues/ABCDEF/members/amy"), member("amy", { roster: [1, 2], winnerPick: 4, predictions: { 1: 9 } }));
    await setDoc(doc(db, "leagues/ABCDEF/members/ben"), member("ben"));
  });
});

const lockRosters = (locked) => seed((db) => setDoc(doc(db, "season/current"), { rostersLocked: locked, openTribal: null }, { merge: true }));
const openTribal = (n) => seed((db) => setDoc(doc(db, "season/current"), { openTribal: n }, { merge: true }));
const amyRef = (db) => doc(db, "leagues/ABCDEF/members/amy");

describe("leagues", () => {
  test("anyone signed in can create a league with valid scoring", async () => {
    await assertSucceeds(setDoc(doc(as("x"), "leagues/ZZZZZZ"), { commissionerUid: "x", scoringRules: allRules, rosterSize: 4 }));
  });
  test("creating with a bad roster size or partial scoring fails", async () => {
    await assertFails(setDoc(doc(as("x"), "leagues/ZZZZZZ"), { commissionerUid: "x", scoringRules: allRules, rosterSize: 11 }));
    await assertFails(setDoc(doc(as("x"), "leagues/ZZZZZY"), { commissionerUid: "x", scoringRules: { correctBoot: 3 } }));
  });
  test("commissioner can change roster size within 1-10 only", async () => {
    await assertSucceeds(updateDoc(doc(as("boss"), "leagues/ABCDEF"), { rosterSize: 5 }));
    await assertFails(updateDoc(doc(as("boss"), "leagues/ABCDEF"), { rosterSize: 0 }));
    await assertFails(updateDoc(doc(as("amy"), "leagues/ABCDEF"), { rosterSize: 5 }));
  });
});

describe("joining", () => {
  test("a player can join with points 0", async () => {
    await assertSucceeds(setDoc(doc(as("cal"), "leagues/ABCDEF/members/cal"), member("cal")));
  });
  test("a player cannot join with points, picks, or as someone else", async () => {
    await assertFails(setDoc(doc(as("cal"), "leagues/ABCDEF/members/cal"), member("cal", { points: 50 })));
    await assertFails(setDoc(doc(as("cal"), "leagues/ABCDEF/members/cal"), member("cal", { roster: [1] })));
    await assertFails(setDoc(doc(as("cal"), "leagues/ABCDEF/members/dee"), member("dee")));
  });
});

describe("roster and winner pick", () => {
  test("editable while rosters are open (no season doc yet)", async () => {
    await assertSucceeds(updateDoc(amyRef(as("amy")), { roster: [1, 2, 3], winnerPick: 5 }));
  });
  test("cannot exceed the league roster size or repeat a castaway", async () => {
    await assertFails(updateDoc(amyRef(as("amy")), { roster: [1, 2, 3, 4] }));
    await assertFails(updateDoc(amyRef(as("amy")), { roster: [1, 1] }));
  });
  test("locked once the game admin locks rosters", async () => {
    await lockRosters(true);
    await assertFails(updateDoc(amyRef(as("amy")), { roster: [3] }));
    await assertFails(updateDoc(amyRef(as("amy")), { winnerPick: 6 }));
    await assertSucceeds(updateDoc(amyRef(as("amy")), { teamName: "Renamed" }));
    await lockRosters(false);
    await assertSucceeds(updateDoc(amyRef(as("amy")), { roster: [3] }));
  });
  test("a player cannot edit someone else's team or their own points", async () => {
    await assertFails(updateDoc(doc(as("ben"), "leagues/ABCDEF/members/amy"), { roster: [7] }));
    await assertFails(updateDoc(amyRef(as("amy")), { points: 100 }));
  });
  test("a player can't delete their own team (leave + rejoin would wipe a penalty)", async () => {
    await assertFails(deleteDoc(amyRef(as("amy"))));
    await assertSucceeds(deleteDoc(amyRef(as("boss"))));
  });
  test("the commissioner can still adjust points", async () => {
    await assertSucceeds(updateDoc(amyRef(as("boss")), { points: 5 }));
  });
});

describe("boot predictions", () => {
  test("closed when no tribal is open", async () => {
    await assertFails(updateDoc(amyRef(as("amy")), { "predictions.2": 5 }));
    await lockRosters(true);
    await assertFails(updateDoc(amyRef(as("amy")), { "predictions.2": 5 }));
  });
  test("only the open tribal can be predicted, and changed until it closes", async () => {
    await openTribal(2);
    await assertSucceeds(updateDoc(amyRef(as("amy")), { "predictions.2": 5 }));
    await assertSucceeds(updateDoc(amyRef(as("amy")), { "predictions.2": 6 }));
    await assertFails(updateDoc(amyRef(as("amy")), { "predictions.3": 5 }));
    await assertFails(updateDoc(amyRef(as("amy")), { "predictions.1": 5 })); // can't rewrite history
    await assertFails(updateDoc(amyRef(as("amy")), { "predictions.1": deleteField() }));
    await assertFails(updateDoc(amyRef(as("amy")), { "predictions.2": "x" }));
    await openTribal(null);
    await assertFails(updateDoc(amyRef(as("amy")), { "predictions.2": 7 }));
    const saved = await getDoc(amyRef(as("amy")));
    assert.equal(saved.data().predictions[2], 6);
  });
  test("predictions still work after rosters lock", async () => {
    await lockRosters(true);
    await openTribal(4);
    await assertSucceeds(updateDoc(amyRef(as("amy")), { "predictions.4": 8 }));
  });
});

describe("season controls and tribal results", () => {
  test("only an active site admin can change the season or results", async () => {
    await assertFails(setDoc(doc(as("boss"), "season/current"), { rostersLocked: true }));
    await assertFails(setDoc(doc(as("boss"), "tribalResults/tribal-01"), { tribalNumber: 1 }));
    await seed((db) => setDoc(doc(db, "adminSessions/admin"), { expiresAt: new Date(Date.now() + 60_000) }));
    await assertSucceeds(setDoc(doc(as("admin"), "season/current"), { rostersLocked: true, openTribal: 3 }));
    await assertFails(setDoc(doc(as("admin"), "season/current"), { rostersLocked: "yes" }));
    await assertFails(setDoc(doc(as("admin"), "season/other"), { rostersLocked: true }));
    await assertSucceeds(setDoc(doc(as("admin"), "tribalResults/tribal-01"), { tribalNumber: 1 }));
  });
  test("an expired admin session is refused", async () => {
    await seed((db) => setDoc(doc(db, "adminSessions/admin"), { expiresAt: new Date(Date.now() - 1000) }));
    await assertFails(setDoc(doc(as("admin"), "season/current"), { rostersLocked: true }));
  });
  test("everyone can read the season state", async () => {
    await assertSucceeds(getDoc(doc(env.unauthenticatedContext().firestore(), "season/current")));
  });
});
