import { contestants } from "./contestants.js?v=20261210-3";
import { scoringSummaryText } from "./scoring.js";
import {
  deleteTribalResult,
  hasActiveAdminSession,
  listAllLeagueDetails,
  observeUser,
  saveTribalResult,
  signInWithGoogle,
  subscribeSeason,
  subscribeTribalResults,
  unlockSiteAdmin,
  updateSeasonState,
} from "./firebase-data.js";
import { DEFAULT_ROSTER_SIZE, RESULT_LIST_FIELDS, computeStandings, eliminationMap, normalizeTribalResult } from "./game-engine.js";

const $ = (selector) => document.querySelector(selector);
const login = $("#site-admin-login");
const dashboard = $("#site-admin-dashboard");
const googleButton = $("#site-admin-google");
const pinForm = $("#site-admin-pin-form");
const message = $("#site-admin-message");
const tribalForm = $("#tribal-result-form");
let results = [];
let leagues = [];
let season = { rostersLocked: false, openTribal: null };
let stopResults = null;
let stopSeason = null;
let dashboardLoaded = false;
let editingId = null; // the saved result loaded with Edit, if any

const escapeHtml = (value) => String(value ?? "").replace(/[&<>'"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" }[char]));
const contestantById = (id) => contestants.find((contestant) => contestant.id === Number(id));
const nameOf = (id) => contestantById(id)?.name || `#${id}`;
const optionList = () => `<option value="">None</option>${contestants.map((contestant) => `<option value="${contestant.id}">${escapeHtml(contestant.name)}</option>`).join("")}`;

tribalForm.elements.votedOutId.innerHTML = optionList();
tribalForm.elements.firemakingWinnerId.innerHTML = optionList();
tribalForm.elements.soleSurvivorId.innerHTML = optionList();

// One checkbox group per list field (immunity, journey, idols, attendance...).
$("#result-groups").innerHTML = RESULT_LIST_FIELDS.map(({ field, label }) => `
  <fieldset class="result-group" data-field="${field}">
    <legend>${escapeHtml(label)}</legend>
    ${field === "attendeeIds" ? '<button type="button" class="select-remaining" data-field="attendeeIds">Select everyone still in the game</button>' : ""}
    <div class="result-checks">${contestants.map((c) => `<label><input type="checkbox" name="${field}" value="${c.id}"> ${escapeHtml(c.name)}</label>`).join("")}</div>
  </fieldset>`).join("");

const resultId = (n) => `tribal-${String(Number(n)).padStart(2, "0")}`;
// Firebase appends the HTTP status ("... [403]") to callable errors.
const cleanError = (error) => String(error?.message || error).replace(/\s*\[\d{3}\]$/, "");
const nextTribalNumber = () => Math.max(0, ...results.map((r) => Number(r.tribalNumber) || 0)) + 1;

// Castaways who left before the tribal number in the form are greyed out.
function refreshEliminatedInForm() {
  const n = Number(tribalForm.elements.tribalNumber.value);
  const eliminated = eliminationMap(results);
  tribalForm.querySelectorAll(".result-checks input").forEach((input) => {
    const outAt = eliminated.get(Number(input.value));
    const out = Boolean(outAt && n && outAt < n);
    input.closest("label").classList.toggle("is-out", out);
    // Someone who left at an earlier tribal can't be part of this one.
    if (out) input.checked = false;
    input.disabled = out;
  });
}

function readableDate(timestamp) {
  return timestamp?.toDate?.().toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) || "Date unavailable";
}

function renderResults(items) {
  results = items;
  $("#tribal-results-admin").innerHTML = items.length ? items.map((raw) => {
    const result = normalizeTribalResult(raw);
    const details = RESULT_LIST_FIELDS.filter(({ field }) => result[field].length)
      .map(({ field, label }) => `${escapeHtml(label)}: ${result[field].map((id) => escapeHtml(nameOf(id))).join(", ")}`);
    if (result.firemakingWinnerId) details.push(`Firemaking: ${escapeHtml(nameOf(result.firemakingWinnerId))}`);
    if (result.mergeReached) details.push("Merge");
    if (result.soleSurvivorId) details.push(`Sole Survivor: ${escapeHtml(nameOf(result.soleSurvivorId))}`);
    return `<article class="result-admin-card">
    <div><small>TRIBAL ${result.tribalNumber}</small><strong>${result.votedOutId || result.votedOutName ? `${escapeHtml(result.votedOutId ? nameOf(result.votedOutId) : result.votedOutName)} voted out` : "Finale"}</strong><span>${details.join(" · ") || "No other events recorded"}</span></div>
    <div class="result-admin-actions"><button data-edit-result="${escapeHtml(raw.id)}">Edit</button><button data-delete-result="${escapeHtml(raw.id)}">Delete</button></div>
  </article>`;
  }).join("") : '<p class="empty-light">No tribal results have been recorded.</p>';
  if (!tribalForm.elements.tribalNumber.value) tribalForm.elements.tribalNumber.value = nextTribalNumber();
  refreshEliminatedInForm();
  renderSeason(season);
  renderLeagues();
}

function renderSeason(next) {
  season = next;
  $("#roster-lock-status").textContent = season.rostersLocked
    ? "Locked. Players can't change their rosters or winner picks."
    : "Open. Players can still change their rosters and winner picks.";
  $("#toggle-roster-lock").textContent = season.rostersLocked ? "Unlock rosters" : "Lock rosters";
  $("#prediction-status").textContent = season.openTribal
    ? `Open for tribal ${season.openTribal}. Close them before the vote is revealed.`
    : "Closed.";
  const input = $("#open-tribal-input");
  if (document.activeElement !== input) input.value = season.openTribal || nextTribalNumber();
}

function renderLeagues() {
  $("#league-count").textContent = `${leagues.length} league${leagues.length === 1 ? "" : "s"}`;
  $("#all-leagues").innerHTML = leagues.length ? leagues.map((league) => {
    const standings = computeStandings(league.members, results, league.scoringRules, { rosterSize: league.rosterSize ?? DEFAULT_ROSTER_SIZE });
    const memberList = standings.length
      ? standings.map((member) => `<div><span><strong>${escapeHtml(member.teamName)}</strong><small>${escapeHtml(member.playerName)} · ${member.score.autoPoints} auto${member.score.adjustment ? ` ${member.score.adjustment > 0 ? "+" : ""}${member.score.adjustment} adj` : ""}</small></span><b>${member.score.total} pts</b></div>`).join("")
      : "No teams have joined.";
    return `<details class="league-admin-card"><summary><span><strong>${escapeHtml(league.name)}</strong><small>${escapeHtml(league.code)} · ${escapeHtml(league.status)}</small></span><b>${standings.length} team${standings.length === 1 ? "" : "s"}</b></summary><div class="league-admin-details"><p><strong>Commissioner:</strong> ${escapeHtml(league.commissionerName)}</p><p><strong>Created:</strong> ${readableDate(league.createdAt)}</p><p><strong>Roster size:</strong> ${Number(league.rosterSize) || DEFAULT_ROSTER_SIZE}</p><p><strong>Scoring:</strong> ${escapeHtml(scoringSummaryText(league.scoringRules))}</p><div class="league-member-list">${memberList}</div><a href="/league.html?code=${encodeURIComponent(league.code)}">Open league →</a></div></details>`;
  }).join("") : '<p class="empty-light">No leagues have been created.</p>';
}

async function loadLeagues() {
  $("#league-count").textContent = "Loading…";
  try { leagues = await listAllLeagueDetails(); renderLeagues(); }
  catch (error) { $("#all-leagues").innerHTML = `<p class="error-text">${escapeHtml(error.message)}</p>`; }
}

async function openDashboard() {
  login.hidden = true;
  dashboard.hidden = false;
  if (!dashboardLoaded) {
    dashboardLoaded = true;
    stopResults = subscribeTribalResults(renderResults, (error) => { $("#tribal-message").textContent = error.message; });
    stopSeason = subscribeSeason(renderSeason, (error) => { $("#season-message").textContent = error.message; });
  }
  await loadLeagues();
}

async function changeSeason(changes, confirmation) {
  const status = $("#season-message");
  if (confirmation && !window.confirm(confirmation)) return;
  try { await updateSeasonState(changes); status.textContent = "Saved."; }
  catch (error) { status.textContent = /permission/i.test(error.message) ? "Your admin session has expired. Reload and enter the PIN again." : error.message; }
}

observeUser(async (user) => {
  if (!user) {
    login.hidden = false; dashboard.hidden = true; googleButton.hidden = false; pinForm.hidden = true;
    return;
  }
  googleButton.hidden = true;
  $("#admin-auth-copy").textContent = `Signed in as ${user.displayName || user.email}. Enter the admin PIN.`;
  message.textContent = "";
  try {
    if (await hasActiveAdminSession()) await openDashboard();
    else pinForm.hidden = false;
  } catch (error) { message.textContent = error.message; pinForm.hidden = false; }
});

googleButton.addEventListener("click", async () => {
  try { await signInWithGoogle(); }
  catch (error) { message.textContent = error.message; }
});

pinForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = event.target.querySelector("button");
  button.disabled = true; message.textContent = "Checking PIN…";
  try { await unlockSiteAdmin($("#site-admin-pin").value); await openDashboard(); }
  catch (error) { message.textContent = cleanError(error); }
  finally { button.disabled = false; }
});

$("#toggle-roster-lock").addEventListener("click", () => changeSeason(
  { rostersLocked: !season.rostersLocked },
  season.rostersLocked ? "Unlock rosters? Players will be able to change their picks again." : "Lock rosters and winner picks for every league?",
));

$("#prediction-control").addEventListener("submit", (event) => {
  event.preventDefault();
  changeSeason({ openTribal: $("#open-tribal-input").value });
});

$("#close-predictions").addEventListener("click", () => changeSeason({ openTribal: null }));

tribalForm.elements.tribalNumber.addEventListener("input", refreshEliminatedInForm);

$("#result-groups").addEventListener("click", (event) => {
  const button = event.target.closest(".select-remaining");
  if (!button) return;
  const n = Number(tribalForm.elements.tribalNumber.value) || Infinity;
  const eliminated = eliminationMap(results);
  tribalForm.querySelectorAll(`input[name="${button.dataset.field}"]`).forEach((input) => {
    const outAt = eliminated.get(Number(input.value));
    input.checked = !(outAt && outAt < n);
  });
});

tribalForm.addEventListener("reset", () => setTimeout(() => {
  editingId = null;
  $("#tribal-editing-note").textContent = "";
  tribalForm.elements.tribalNumber.value = nextTribalNumber();
  refreshEliminatedInForm();
}, 0));

tribalForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.target;
  const data = Object.fromEntries(new FormData(form).entries());
  const result = {
    tribalNumber: data.tribalNumber,
    votedOutId: data.votedOutId,
    votedOutName: contestantById(data.votedOutId)?.name || "",
    firemakingWinnerId: data.firemakingWinnerId,
    soleSurvivorId: data.soleSurvivorId,
    soleSurvivorName: contestantById(data.soleSurvivorId)?.name || "",
    mergeReached: form.elements.mergeReached.checked,
    notes: data.notes,
  };
  for (const { field } of RESULT_LIST_FIELDS) {
    result[field] = [...form.querySelectorAll(`input[name="${field}"]:checked`)].map((input) => Number(input.value));
  }
  const status = $("#tribal-message");
  const targetId = resultId(data.tribalNumber);
  const moving = editingId && editingId !== targetId;
  const exists = results.some((item) => item.id === targetId);
  if (moving && !window.confirm(`Move this result to tribal ${Number(data.tribalNumber)}? The old entry will be removed.${exists ? ` This also replaces the saved tribal ${Number(data.tribalNumber)}.` : ""}`)) return;
  if (!moving && exists && editingId !== targetId && !window.confirm(`Replace the saved result for tribal ${data.tribalNumber}?`)) return;
  const button = form.querySelector("button[type='submit']");
  button.disabled = true;
  try {
    await saveTribalResult(result);
    if (moving) await deleteTribalResult(editingId);
    status.textContent = `Tribal ${data.tribalNumber} saved. Scores in every league update automatically.`;
    if (season.openTribal === Number(data.tribalNumber)) {
      await updateSeasonState({ openTribal: null });
      status.textContent += ` Boot predictions for tribal ${data.tribalNumber} are now closed.`;
    }
    form.reset();
  } catch (error) {
    status.textContent = /permission/i.test(error.message) ? "Your admin session has expired. Reload and enter the PIN again." : cleanError(error);
  } finally { button.disabled = false; }
});

$("#tribal-results-admin").addEventListener("click", async (event) => {
  const edit = event.target.closest("[data-edit-result]");
  const remove = event.target.closest("[data-delete-result]");
  if (edit) {
    const raw = results.find((item) => item.id === edit.dataset.editResult);
    if (!raw) return;
    const result = normalizeTribalResult(raw);
    editingId = raw.id;
    $("#tribal-editing-note").textContent = `Editing tribal ${result.tribalNumber}. Change the number to move it; Clear form to start a new one.`;
    ["tribalNumber", "votedOutId", "firemakingWinnerId", "soleSurvivorId", "notes"].forEach((name) => { tribalForm.elements[name].value = result[name] ?? ""; });
    tribalForm.elements.mergeReached.checked = result.mergeReached;
    for (const { field } of RESULT_LIST_FIELDS) {
      const chosen = new Set(result[field]);
      tribalForm.querySelectorAll(`input[name="${field}"]`).forEach((input) => { input.checked = chosen.has(Number(input.value)); });
    }
    refreshEliminatedInForm();
    tribalForm.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  if (remove) {
    if (!window.confirm("Delete this tribal result? Scores in every league will change.")) return;
    try { await deleteTribalResult(remove.dataset.deleteResult); }
    catch (error) { $("#tribal-message").textContent = error.message; }
  }
});

$("#refresh-admin").addEventListener("click", loadLeagues);
window.addEventListener("beforeunload", () => { stopResults?.(); stopSeason?.(); });
