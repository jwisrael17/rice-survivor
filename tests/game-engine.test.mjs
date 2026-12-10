import assert from "node:assert/strict";
import { test } from "node:test";
import {
  clampRosterSize,
  computeStandings,
  eliminationMap,
  normalizePicks,
  normalizeTribalResult,
  scoreMember,
  soleSurvivorOf,
  validatePicks,
  validatePrediction,
} from "../game-engine.js";
import { defaultScoringRules } from "../scoring.js";

// Distinct values (each at most 100, the allowed maximum).
const rules = {
  correctBoot: 1, individualImmunity: 2, tribalImmunity: 4, firemaking: 8, journey: 16,
  idolFound: 32, idolPlayed: 64, idolSuccess: 3, surviveVote: 5, correctVote: 7,
  makeMerge: 11, soleSurvivor: 13,
};
const paid = (score) => score.breakdown.map((b) => `${b.castawayId}:${b.rule}`).sort();
const ids = Array.from({ length: 18 }, (_, i) => i + 1);

test("correct boot prediction scores; wrong one does not", () => {
  const results = [{ tribalNumber: 1, votedOutId: 17 }, { tribalNumber: 2, votedOutId: 3 }];
  const member = { predictions: { 1: 17, 2: 4 } };
  const score = scoreMember(member, results, rules);
  assert.equal(score.autoPoints, 1);
  assert.deepEqual(score.breakdown.map((b) => [b.tribalNumber, b.rule]), [[1, "correctBoot"]]);
});

test("each list field pays only rostered castaways", () => {
  const result = {
    tribalNumber: 1, votedOutId: 9,
    individualImmunityIds: [1, 5], tribalImmunityIds: [1, 2, 6], journeyIds: [2],
    idolFoundIds: [1], idolPlayedIds: [2], idolSuccessIds: [2], correctVoteIds: [1, 7],
  };
  const score = scoreMember({ roster: [1, 2] }, [result], rules);
  assert.deepEqual(paid(score), [
    "1:correctVote", "1:idolFound", "1:individualImmunity", "1:tribalImmunity",
    "2:idolPlayed", "2:idolSuccess", "2:journey", "2:tribalImmunity",
  ]);
  assert.equal(score.autoPoints, (2 + 4 + 32 + 7) + (4 + 16 + 64 + 3));
});

test("survive a vote pays attendees except the person voted out", () => {
  const result = { tribalNumber: 1, votedOutId: 2, attendeeIds: [1, 2, 3] };
  assert.deepEqual(paid(scoreMember({ roster: [1, 2] }, [result], rules)), ["1:surviveVote"]);
});

test("firemaking winner scores", () => {
  const result = { tribalNumber: 12, votedOutId: 4, firemakingWinnerId: 3 };
  assert.equal(scoreMember({ roster: [3] }, [result], rules).autoPoints, 8);
});

test("make the merge pays rostered castaways still in the game at the first merge tribal", () => {
  const results = [
    { tribalNumber: 1, votedOutId: 1 },
    { tribalNumber: 2, votedOutId: 2, mergeReached: true },
    { tribalNumber: 3, votedOutId: 3, mergeReached: true }, // only the first merge tribal counts
  ];
  // 1 was out before the merge; 2 was booted at the merge tribal but made it; 4 made it.
  const score = scoreMember({ roster: [1, 2, 4] }, results, rules);
  assert.equal(score.breakdown.filter((b) => b.rule === "makeMerge").map((b) => b.castawayId).join(), "2,4");
});

test("castaways earn nothing after they leave the game", () => {
  const results = [
    { tribalNumber: 1, votedOutId: 5 },
    { tribalNumber: 2, votedOutId: 6, individualImmunityIds: [5], attendeeIds: [5, 6, 7], correctVoteIds: [5] },
  ];
  assert.equal(scoreMember({ roster: [5] }, results, rules).autoPoints, 0);
});

test("results are scored in tribal order regardless of how they arrive", () => {
  const results = [
    { tribalNumber: 2, votedOutId: 6, individualImmunityIds: [5] },
    { tribalNumber: 1, votedOutId: 5 },
  ];
  assert.equal(scoreMember({ roster: [5] }, results, rules).autoPoints, 0);
});

test("Sole Survivor pick scores once, from the latest result that names a winner", () => {
  const results = [{ tribalNumber: 13, votedOutId: 2, soleSurvivorId: 4 }, { tribalNumber: 14, soleSurvivorId: 8 }];
  assert.equal(soleSurvivorOf(results).id, 8);
  assert.equal(scoreMember({ winnerPick: 8 }, results, rules).autoPoints, 13);
  assert.equal(scoreMember({ winnerPick: 4 }, results, rules).autoPoints, 0);
});

test("old-format results (single immunity and advantage fields) still score", () => {
  const old = { tribalNumber: 1, votedOutId: 17, immunityWinnerId: 5, advantageFinderId: 1, soleSurvivorId: null };
  assert.deepEqual(normalizeTribalResult(old).individualImmunityIds, [5]);
  assert.deepEqual(normalizeTribalResult(old).idolFoundIds, [1]);
  assert.equal(scoreMember({ roster: [1, 5] }, [old], rules).autoPoints, 2 + 32);
  // A new list field, even empty, overrides the old single field.
  assert.deepEqual(normalizeTribalResult({ ...old, individualImmunityIds: [] }).individualImmunityIds, []);
});

test("commissioner adjustment is added to the automatic total", () => {
  const score = scoreMember({ roster: [1], points: -3 }, [{ tribalNumber: 1, individualImmunityIds: [1] }], defaultScoringRules);
  assert.equal(score.autoPoints, defaultScoringRules.individualImmunity);
  assert.equal(score.adjustment, -3);
  assert.equal(score.total, defaultScoringRules.individualImmunity - 3);
});

test("a rule worth 0 adds no breakdown line", () => {
  const score = scoreMember({ roster: [1] }, [{ tribalNumber: 1, journeyIds: [1] }], { ...rules, journey: 0 });
  assert.equal(score.breakdown.length, 0);
});

test("league scoring rules saved by the old site are honoured", () => {
  const legacy = { individualImmunity: 4, surviveTribal: 1 };
  const score = scoreMember({ roster: [1] }, [{ tribalNumber: 1, individualImmunityIds: [1], attendeeIds: [1] }], legacy);
  assert.equal(score.autoPoints, 5);
});

test("roster is capped at the league's roster size and cleaned", () => {
  assert.deepEqual(normalizePicks({ roster: [1, 1, "2", "x", 3, 4, 5] }, 3).roster, [1, 2, 3]);
  assert.equal(clampRosterSize(99), 10);
  assert.equal(clampRosterSize(0), 1);
  assert.equal(clampRosterSize("abc"), 4);
});

test("standings rank ties together and order them by team name", () => {
  const results = [{ tribalNumber: 1, votedOutId: 9, individualImmunityIds: [1] }];
  const standings = computeStandings([
    { teamName: "Zeta", roster: [2] },
    { teamName: "Alpha", roster: [1] },
    { teamName: "Beta", roster: [1] },
  ], results, rules);
  assert.deepEqual(standings.map((m) => [m.rank, m.teamName]), [[1, "Alpha"], [1, "Beta"], [3, "Zeta"]]);
});

test("eliminationMap uses the first boot of each castaway", () => {
  const map = eliminationMap([{ tribalNumber: 3, votedOutId: 2 }, { tribalNumber: 1, votedOutId: 2 }]);
  assert.equal(map.get(2), 1);
});

test("garbage results are ignored rather than crashing", () => {
  const results = [null, {}, { tribalNumber: "x" }, { tribalNumber: 1, votedOutId: "abc", attendeeIds: "nope" }].map((r) => r || {});
  assert.equal(scoreMember({ roster: [1] }, results, rules).autoPoints, 0);
});

test("validatePicks enforces size, duplicates, the cast, and eliminations", () => {
  const opts = { rosterSize: 2, castawayIds: ids, eliminatedIds: [17] };
  assert.deepEqual(validatePicks({ roster: [1, 2], winnerPick: 3 }, opts), { roster: [1, 2], winnerPick: 3 });
  assert.throws(() => validatePicks({ roster: [1, 2, 3] }, opts), /hold 2 castaways/);
  assert.throws(() => validatePicks({ roster: [1, 1] }, opts), /same castaway twice/);
  assert.throws(() => validatePicks({ roster: [99] }, opts), /isn't in the cast/);
  assert.throws(() => validatePicks({ roster: [17] }, opts), /already left/);
  assert.throws(() => validatePicks({ roster: [], winnerPick: 17 }, opts), /already left/);
  assert.equal(validatePicks({ roster: [] }, opts).winnerPick, null);
});

test("validatePrediction only accepts the open tribal and a castaway still in the game", () => {
  const opts = { openTribal: 3, castawayIds: ids, eliminatedIds: [17] };
  assert.deepEqual(validatePrediction(3, "5", opts), { tribalNumber: 3, castawayId: 5 });
  assert.throws(() => validatePrediction(2, 5, opts), /closed/);
  assert.throws(() => validatePrediction(3, 5, { ...opts, openTribal: null }), /closed/);
  assert.throws(() => validatePrediction(3, 17, opts), /already left/);
  assert.throws(() => validatePrediction(3, "", opts), /Choose/);
});

test("a firemaking win doesn't count for someone already out (bad data)", () => {
  const results = [{ tribalNumber: 3, votedOutId: 8 }, { tribalNumber: 4, votedOutId: 2, firemakingWinnerId: 8 }];
  assert.equal(scoreMember({ roster: [8] }, results, rules).autoPoints, 0);
});

test("a team can keep (or drop) a saved castaway who has left, but can't add one", () => {
  const opts = { rosterSize: 3, castawayIds: ids, eliminatedIds: [2, 7], previous: { roster: [1, 2], winnerPick: 7 } };
  assert.deepEqual(validatePicks({ roster: [1, 2], winnerPick: 7 }, opts), { roster: [1, 2], winnerPick: 7 });
  assert.deepEqual(validatePicks({ roster: [1], winnerPick: 3 }, opts).roster, [1]);
  assert.throws(() => validatePicks({ roster: [1, 2, 7] }, opts), /can't add someone/);
  assert.throws(() => validatePicks({ roster: [1], winnerPick: 2 }, opts), /already left/);
});
