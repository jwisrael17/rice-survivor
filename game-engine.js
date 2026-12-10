// Automatic scoring.
//
// Turns the official tribal results (recorded on the site admin page) plus
// each team's picks (roster, Sole Survivor pick, weekly boot predictions)
// into points, using a league's scoring rules. Everything here is pure: no
// Firebase, no DOM. The league page, commissioner dashboard and tests all
// call the same functions, so every screen agrees on the score.

import { resolveScoringRules, scoringLabel } from "./scoring.js";

export const DEFAULT_ROSTER_SIZE = 4;
export const MIN_ROSTER_SIZE = 1;
export const MAX_ROSTER_SIZE = 10;

// Result fields that hold a list of castaways, and the scoring rule each one
// pays out to every rostered castaway in the list.
export const RESULT_LIST_FIELDS = Object.freeze([
  { field: "individualImmunityIds", rule: "individualImmunity", label: "Won individual immunity" },
  { field: "tribalImmunityIds", rule: "tribalImmunity", label: "On the tribe that won immunity" },
  { field: "journeyIds", rule: "journey", label: "Went on a journey" },
  { field: "idolFoundIds", rule: "idolFound", label: "Found an idol or advantage" },
  { field: "idolPlayedIds", rule: "idolPlayed", label: "Played an idol or advantage" },
  { field: "idolSuccessIds", rule: "idolSuccess", label: "Played an idol or advantage successfully" },
  { field: "attendeeIds", rule: "surviveVote", label: "Attended tribal council (survivors score)" },
  { field: "correctVoteIds", rule: "correctVote", label: "Voted for the boot or in the correct split" },
]);

const toId = (value) => {
  if (value === null || value === undefined || value === "") return null;
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
};

const toIdList = (value) => {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map(toId).filter((id) => id !== null))];
};

export function clampRosterSize(value) {
  const size = Number(value);
  if (!Number.isInteger(size)) return DEFAULT_ROSTER_SIZE;
  return Math.min(MAX_ROSTER_SIZE, Math.max(MIN_ROSTER_SIZE, size));
}

/**
 * Bring a stored tribal result into one shape. Results saved by the older
 * admin form used single `immunityWinnerId` and `advantageFinderId` fields;
 * those still count, unless the newer list field is present.
 */
export function normalizeTribalResult(raw = {}) {
  const result = {
    id: raw.id,
    tribalNumber: Number(raw.tribalNumber),
    votedOutId: toId(raw.votedOutId),
    firemakingWinnerId: toId(raw.firemakingWinnerId),
    soleSurvivorId: toId(raw.soleSurvivorId),
    mergeReached: raw.mergeReached === true,
    votedOutName: typeof raw.votedOutName === "string" ? raw.votedOutName : "",
    notes: typeof raw.notes === "string" ? raw.notes : "",
  };
  for (const { field } of RESULT_LIST_FIELDS) result[field] = toIdList(raw[field]);
  if (!Array.isArray(raw.individualImmunityIds) && toId(raw.immunityWinnerId)) {
    result.individualImmunityIds = [toId(raw.immunityWinnerId)];
  }
  if (!Array.isArray(raw.idolFoundIds) && toId(raw.advantageFinderId)) {
    result.idolFoundIds = [toId(raw.advantageFinderId)];
  }
  return result;
}

function sortedResults(results) {
  return results
    .map(normalizeTribalResult)
    .filter((result) => Number.isInteger(result.tribalNumber) && result.tribalNumber > 0)
    .sort((a, b) => a.tribalNumber - b.tribalNumber);
}

/** Map of castaway id -> tribal number they left the game at. */
export function eliminationMap(results) {
  const eliminated = new Map();
  for (const result of sortedResults(results)) {
    if (result.votedOutId && !eliminated.has(result.votedOutId)) {
      eliminated.set(result.votedOutId, result.tribalNumber);
    }
  }
  return eliminated;
}

/** Whether castaway `id` was still in the game going into tribal `tribalNumber`. */
const inGameAt = (eliminated, id, tribalNumber) => !eliminated.has(id) || eliminated.get(id) >= tribalNumber;

/** The tribal number the season's Sole Survivor was recorded at, and who. */
export function soleSurvivorOf(results) {
  const withWinner = sortedResults(results).filter((result) => result.soleSurvivorId);
  const last = withWinner.at(-1);
  return last ? { id: last.soleSurvivorId, tribalNumber: last.tribalNumber } : null;
}

/** Normalize a member's picks. Unknown or duplicate ids are dropped. */
export function normalizePicks(member = {}, rosterSize = DEFAULT_ROSTER_SIZE) {
  const roster = toIdList(member.roster).slice(0, clampRosterSize(rosterSize));
  const predictions = {};
  if (member.predictions && typeof member.predictions === "object") {
    for (const [tribal, castaway] of Object.entries(member.predictions)) {
      const tribalNumber = Number(tribal);
      const id = toId(castaway);
      if (Number.isInteger(tribalNumber) && tribalNumber > 0 && id) predictions[tribalNumber] = id;
    }
  }
  return { roster, winnerPick: toId(member.winnerPick), predictions };
}

/**
 * Score one team.
 * Returns { autoPoints, adjustment, total, breakdown } where breakdown is a
 * list of { tribalNumber, rule, label, castawayId, points } entries.
 * `member.points` is the commissioner's manual adjustment (bonus or penalty).
 */
export function scoreMember(member, results, scoringRules, { rosterSize = DEFAULT_ROSTER_SIZE } = {}) {
  const rules = resolveScoringRules(scoringRules);
  const { roster, winnerPick, predictions } = normalizePicks(member, rosterSize);
  const rosterSet = new Set(roster);
  const ordered = sortedResults(results);
  const eliminated = eliminationMap(ordered);
  const breakdown = [];
  const award = (tribalNumber, rule, castawayId, detail) => {
    if (!rules[rule]) return;
    breakdown.push({ tribalNumber, rule, label: detail || scoringLabel(rule), castawayId, points: rules[rule] });
  };

  const mergeTribal = ordered.find((result) => result.mergeReached)?.tribalNumber ?? null;

  for (const result of ordered) {
    const n = result.tribalNumber;
    const activeRostered = (ids) => ids.filter((id) => rosterSet.has(id) && inGameAt(eliminated, id, n));

    if (result.votedOutId && predictions[n] === result.votedOutId) {
      award(n, "correctBoot", result.votedOutId);
    }
    for (const { field, rule } of RESULT_LIST_FIELDS) {
      let ids = activeRostered(result[field]);
      if (rule === "surviveVote") ids = ids.filter((id) => id !== result.votedOutId);
      ids.forEach((id) => award(n, rule, id));
    }
    if (result.firemakingWinnerId && activeRostered([result.firemakingWinnerId]).length) {
      award(n, "firemaking", result.firemakingWinnerId);
    }
    if (n === mergeTribal) {
      roster.filter((id) => inGameAt(eliminated, id, n)).forEach((id) => award(n, "makeMerge", id));
    }
  }

  const winner = soleSurvivorOf(ordered);
  if (winner && winnerPick === winner.id) award(winner.tribalNumber, "soleSurvivor", winner.id);

  const autoPoints = breakdown.reduce((sum, item) => sum + item.points, 0);
  const adjustment = Number.isFinite(Number(member.points)) ? Number(member.points) : 0;
  return { autoPoints, adjustment, total: autoPoints + adjustment, breakdown };
}

/**
 * Score and rank every team in a league. Ties share a rank (1, 2, 2, 4).
 * Ties are listed alphabetically by team name so the order is stable.
 */
export function computeStandings(members, results, scoringRules, options = {}) {
  const scored = members.map((member) => ({ ...member, score: scoreMember(member, results, scoringRules, options) }));
  scored.sort((a, b) => b.score.total - a.score.total
    || String(a.teamName || "").localeCompare(String(b.teamName || "")));
  let rank = 0;
  scored.forEach((member, index) => {
    if (index === 0 || member.score.total !== scored[index - 1].score.total) rank = index + 1;
    member.rank = rank;
  });
  return scored;
}

/** Validate a roster + winner pick before saving. Throws a readable error. */
export function validatePicks({ roster, winnerPick }, { rosterSize = DEFAULT_ROSTER_SIZE, castawayIds = [], eliminatedIds = [], previous = {} } = {}) {
  const size = clampRosterSize(rosterSize);
  const known = new Set(castawayIds);
  const out = new Set(eliminatedIds);
  const ids = Array.isArray(roster) ? roster.map(Number) : [];
  if (ids.some((id) => !known.has(id))) throw new Error("Your roster includes someone who isn't in the cast.");
  if (new Set(ids).size !== ids.length) throw new Error("You picked the same castaway twice.");
  if (ids.length > size) throw new Error(`Rosters in this league hold ${size} castaway${size === 1 ? "" : "s"}.`);
  // Someone already on your saved roster who has since left can stay (you'd
  // otherwise be unable to save anything); you just can't ADD them.
  const kept = new Set(normalizePicks(previous, MAX_ROSTER_SIZE).roster);
  if (ids.some((id) => out.has(id) && !kept.has(id))) throw new Error("You can't add someone who has already left the game.");
  const pick = toId(winnerPick);
  if (pick !== null && !known.has(pick)) throw new Error("Choose your Sole Survivor pick from the cast.");
  if (pick !== null && out.has(pick) && pick !== toId(previous.winnerPick)) throw new Error("Your Sole Survivor pick has already left the game.");
  return { roster: ids, winnerPick: pick };
}

/** Validate a weekly boot prediction before saving. Throws a readable error. */
export function validatePrediction(tribalNumber, castawayId, { openTribal, castawayIds = [], eliminatedIds = [] } = {}) {
  const n = Number(tribalNumber);
  if (!Number.isInteger(openTribal) || n !== openTribal) throw new Error("Boot predictions are closed right now.");
  const id = toId(castawayId);
  if (!id || !castawayIds.includes(id)) throw new Error("Choose who you think goes home.");
  if (eliminatedIds.includes(id)) throw new Error("That castaway has already left the game.");
  return { tribalNumber: n, castawayId: id };
}
