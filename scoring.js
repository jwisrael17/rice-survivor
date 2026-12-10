// Single source of truth for fantasy scoring.
//
// Every page (homepage table, create-league form, commissioner form, league
// page, site admin) reads its point categories from SCORING_RULES, so the
// names and labels can no longer drift apart. To add, rename, or reorder a
// category, change it here only.

export const MIN_POINTS = 0;
export const MAX_POINTS = 100;

export const SCORING_RULES = Object.freeze([
  { key: "correctBoot", label: "Correct weekly boot", defaultPoints: 3 },
  { key: "individualImmunity", label: "Individual immunity", defaultPoints: 3 },
  { key: "tribalImmunity", label: "Tribal immunity", defaultPoints: 2 },
  { key: "firemaking", label: "Win firemaking", defaultPoints: 3 },
  { key: "journey", label: "Go on journey", defaultPoints: 2 },
  { key: "idolFound", label: "Gain idol or advantage", defaultPoints: 2 },
  { key: "idolPlayed", label: "Play idol or advantage", defaultPoints: 1 },
  { key: "idolSuccess", label: "Successfully play idol or advantage", defaultPoints: 2 },
  { key: "surviveVote", label: "Survive round of voting", defaultPoints: 1 },
  { key: "correctVote", label: "Vote correctly or be in correct split vote", defaultPoints: 1 },
  { key: "makeMerge", label: "Make the merge", defaultPoints: 3 },
  { key: "soleSurvivor", label: "Pick the Sole Survivor", defaultPoints: 12, highlight: true },
].map(Object.freeze));

export const SCORING_KEYS = Object.freeze(SCORING_RULES.map((rule) => rule.key));

export const defaultScoringRules = Object.freeze(
  Object.fromEntries(SCORING_RULES.map((rule) => [rule.key, rule.defaultPoints]))
);

// Names used by earlier versions of the site. Leagues created before this
// file existed may have these keys saved in Firestore, so they are still
// understood when reading. A canonical key always wins over a legacy one.
export const LEGACY_KEY_ALIASES = Object.freeze({
  indivImmunity: "individualImmunity",
  tribeImmunity: "tribalImmunity",
  firemakingWin: "firemaking",
  journeyTrip: "journey",
  idolAdvantage: "idolFound",
  advantageFound: "idolFound",
  idolAdvantagePlay: "idolPlayed",
  idolAdvantageSuccess: "idolSuccess",
  surviveRound: "surviveVote",
  surviveTribal: "surviveVote",
});

const ruleByKey = new Map(SCORING_RULES.map((rule) => [rule.key, rule]));

export const scoringLabel = (key) => ruleByKey.get(key)?.label ?? key;

function isValidPoints(value) {
  return Number.isInteger(value) && value >= MIN_POINTS && value <= MAX_POINTS;
}

function toNumber(value) {
  if (typeof value === "string" && value.trim() === "") return NaN;
  return Number(value);
}

// Collapse legacy names onto canonical keys. Unknown keys are dropped.
function canonicalEntries(values) {
  const result = {};
  if (!values || typeof values !== "object") return result;
  for (const [legacyKey, key] of Object.entries(LEGACY_KEY_ALIASES)) {
    if (values[legacyKey] !== undefined && values[legacyKey] !== null) result[key] = values[legacyKey];
  }
  for (const key of SCORING_KEYS) {
    if (values[key] !== undefined && values[key] !== null) result[key] = values[key];
  }
  return result;
}

/**
 * Validate user input (a form or an API call) before it is saved.
 * Returns a complete, canonical rules object. Missing values fall back to the
 * defaults; any present value that is not a whole number from 0 to 100 throws
 * an error naming the category.
 */
export function normalizeScoringRules(values = {}) {
  const provided = canonicalEntries(values);
  return Object.fromEntries(SCORING_RULES.map(({ key, label, defaultPoints }) => {
    if (!(key in provided)) return [key, defaultPoints];
    const value = toNumber(provided[key]);
    if (!isValidPoints(value)) {
      throw new Error(`"${label}" must be a whole number from ${MIN_POINTS} to ${MAX_POINTS}.`);
    }
    return [key, value];
  }));
}

/**
 * Read rules that are already stored (possibly by an older version of the
 * site). Never throws: invalid or missing values fall back to the defaults so
 * a page can always render.
 */
export function resolveScoringRules(stored = {}) {
  const provided = canonicalEntries(stored);
  return Object.fromEntries(SCORING_RULES.map(({ key, defaultPoints }) => {
    const value = toNumber(provided[key]);
    return [key, isValidPoints(value) ? value : defaultPoints];
  }));
}

/** Read point values from a form whose inputs are named by scoring key. */
export function readScoringForm(form) {
  const data = new FormData(form);
  return Object.fromEntries(SCORING_KEYS.filter((key) => data.has(key)).map((key) => [key, data.get(key)]));
}

const escapeHtml = (value) => String(value).replace(/[&<>'"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" }[char]));

/** HTML for the number inputs of a scoring form. */
export function scoringInputsHtml(values = defaultScoringRules, idPrefix = "score") {
  const rules = resolveScoringRules(values);
  return SCORING_RULES.map(({ key, label }) => {
    const id = `${idPrefix}-${key}`;
    return `<label for="${id}">${escapeHtml(label)}<input id="${id}" name="${key}" type="number" inputmode="numeric" min="${MIN_POINTS}" max="${MAX_POINTS}" step="1" value="${rules[key]}" required /></label>`;
  }).join("");
}

/** HTML rows of "label / +points", used by the homepage and league page. */
export function scoringRowsHtml(values = defaultScoringRules) {
  const rules = resolveScoringRules(values);
  return SCORING_RULES.map(({ key, label, highlight }) =>
    `<div${highlight ? ' class="accent"' : ""}><span>${escapeHtml(label)}</span><strong>+${rules[key]}</strong></div>`
  ).join("");
}

/** One-line summary, used by the site admin league list. */
export function scoringSummaryText(values = {}) {
  const rules = resolveScoringRules(values);
  return SCORING_RULES.map(({ key, label }) => `${label} ${rules[key]}`).join(" · ");
}
