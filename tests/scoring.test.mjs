import assert from "node:assert/strict";
import { test } from "node:test";
import {
  LEGACY_KEY_ALIASES,
  SCORING_KEYS,
  SCORING_RULES,
  defaultScoringRules,
  normalizeScoringRules,
  resolveScoringRules,
  scoringInputsHtml,
  scoringRowsHtml,
} from "../scoring.js";

test("every rule has a unique key, a label, and a valid default", () => {
  assert.equal(new Set(SCORING_KEYS).size, SCORING_KEYS.length);
  for (const rule of SCORING_RULES) {
    assert.ok(rule.label.length > 0);
    assert.ok(Number.isInteger(rule.defaultPoints) && rule.defaultPoints >= 0 && rule.defaultPoints <= 100);
  }
});

test("legacy aliases point at real keys and never shadow a canonical key", () => {
  for (const [legacy, key] of Object.entries(LEGACY_KEY_ALIASES)) {
    assert.ok(SCORING_KEYS.includes(key), `${legacy} -> ${key}`);
    assert.ok(!SCORING_KEYS.includes(legacy), legacy);
  }
});

test("normalize fills defaults and returns every key", () => {
  assert.deepEqual(normalizeScoringRules({}), { ...defaultScoringRules });
  assert.deepEqual(Object.keys(normalizeScoringRules({})), SCORING_KEYS);
});

test("normalize keeps every custom value from a form (strings included)", () => {
  const input = Object.fromEntries(SCORING_KEYS.map((key, index) => [key, String(index + 10)]));
  const result = normalizeScoringRules(input);
  SCORING_KEYS.forEach((key, index) => assert.equal(result[key], index + 10));
});

test("normalize understands the names the old create form sent", () => {
  const oldForm = {
    correctBoot: "5", indivImmunity: "6", tribeImmunity: "7", firemaking: "8", journey: "9",
    idolAdvantage: "10", idolAdvantagePlay: "11", idolAdvantageSuccess: "12",
    surviveRound: "13", correctVote: "14", makeMerge: "15", soleSurvivor: "16",
  };
  assert.deepEqual(normalizeScoringRules(oldForm), {
    correctBoot: 5, individualImmunity: 6, tribalImmunity: 7, firemaking: 8, journey: 9,
    idolFound: 10, idolPlayed: 11, idolSuccess: 12, surviveVote: 13, correctVote: 14,
    makeMerge: 15, soleSurvivor: 16,
  });
});

test("canonical key wins over a legacy key", () => {
  assert.equal(normalizeScoringRules({ indivImmunity: 9, individualImmunity: 4 }).individualImmunity, 4);
});

test("normalize rejects bad values and names the category", () => {
  for (const bad of [-1, 101, 2.5, "abc", "", "  "]) {
    assert.throws(() => normalizeScoringRules({ firemaking: bad }), /Win firemaking/);
  }
});

test("normalize ignores unknown keys", () => {
  assert.equal("leagueName" in normalizeScoringRules({ leagueName: "Lovett" }), false);
});

test("resolve reads leagues saved by the old site without throwing", () => {
  // Shape the old createLeague actually stored.
  const stored = { correctBoot: 3, individualImmunity: 4, advantageFound: 2, surviveTribal: 1, makeMerge: 5, soleSurvivor: 15 };
  const rules = resolveScoringRules(stored);
  assert.equal(rules.individualImmunity, 4);
  assert.equal(rules.idolFound, 2);
  assert.equal(rules.surviveVote, 1);
  assert.equal(rules.makeMerge, 5);
  assert.equal(rules.soleSurvivor, 15);
  assert.equal(rules.firemaking, defaultScoringRules.firemaking);
});

test("resolve falls back to defaults for garbage instead of throwing", () => {
  assert.deepEqual(resolveScoringRules(null), { ...defaultScoringRules });
  assert.equal(resolveScoringRules({ journey: "lots" }).journey, defaultScoringRules.journey);
  assert.equal(resolveScoringRules({ journey: 500 }).journey, defaultScoringRules.journey);
});

test("generated HTML has one input and one row per rule", () => {
  const inputs = scoringInputsHtml();
  for (const key of SCORING_KEYS) assert.ok(inputs.includes(`name="${key}"`), key);
  assert.equal((scoringRowsHtml().match(/<div/g) || []).length, SCORING_RULES.length);
  assert.ok(scoringRowsHtml({ soleSurvivor: 20 }).includes("+20"));
});

test("firestore.rules validates exactly the keys in scoring.js", async () => {
  const { readFileSync } = await import("node:fs");
  const rules = readFileSync(new URL("../firestore.rules", import.meta.url), "utf8");
  const hasOnly = rules.match(/hasOnly\(\[([^\]]*)\]\)/)[1].match(/"([^"]+)"/g).map((k) => k.slice(1, -1));
  const hasAll = rules.match(/hasAll\(\[([^\]]*)\]\)/)[1].match(/"([^"]+)"/g).map((k) => k.slice(1, -1));
  const checked = [...rules.matchAll(/validPoints\(rules, "([^"]+)"\)/g)].map((m) => m[1]);
  assert.deepEqual(hasOnly, SCORING_KEYS);
  assert.deepEqual(hasAll, SCORING_KEYS);
  assert.deepEqual(checked, SCORING_KEYS);
});
