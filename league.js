import {
  currentUser,
  joinLeague,
  observeUser,
  saveMyPicks,
  saveMyPrediction,
  signInWithGoogle,
  signOut,
  subscribeLeague,
  subscribeSeason,
  subscribeTribalResults,
} from "./firebase-data.js";
import { contestants } from "./contestants.js?v=20261210-3";
import {
  DEFAULT_ROSTER_SIZE,
  clampRosterSize,
  computeStandings,
  eliminationMap,
  normalizePicks,
  normalizeTribalResult,
  validatePicks,
  validatePrediction,
} from "./game-engine.js";
import { scoringRowsHtml } from "./scoring.js";

const code = new URLSearchParams(location.search).get("code")?.toUpperCase();
const $ = (selector) => document.querySelector(selector);
const errorEl = $("#league-error");
const authButton = $("#auth-button");
const picksForm = $("#picks-form");
const predictionForm = $("#prediction-form");

const state = { league: null, results: [], season: { rostersLocked: false, openTribal: null }, user: null };
let picksRenderKey = "";
let picksDirty = false;
let predictionRenderKey = "";

const escapeHtml = (value) => String(value ?? "").replace(/[&<>'"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" }[char]));
const castawayIds = contestants.map((c) => c.id);
const nameOf = (id) => contestants.find((c) => c.id === id)?.name || `Castaway ${id}`;
const pad = (n) => String(n).padStart(2, "0");

function eliminatedIds() {
  return [...eliminationMap(state.results).keys()];
}

function myMember() {
  if (!state.user || !state.league) return null;
  return state.league.members.find((member) => member.id === state.user.uid) || null;
}

function rosterSize() {
  return clampRosterSize(state.league?.rosterSize ?? DEFAULT_ROSTER_SIZE);
}

function renderSeasonBanner() {
  const { rostersLocked } = state.season;
  const open = openTribal();
  const parts = [rostersLocked ? "Rosters are locked." : "Rosters and winner picks are open."];
  parts.push(open ? `Boot predictions are open for tribal ${open}.` : "Boot predictions are closed.");
  $("#season-banner").textContent = parts.join(" ");
}

function breakdownHtml(member) {
  const lines = member.score.breakdown.map((item) => `<li><b>T${pad(item.tribalNumber)}</b><span>${escapeHtml(nameOf(item.castawayId))} · ${escapeHtml(item.label)}</span><em>+${item.points}</em></li>`);
  if (member.score.adjustment) {
    lines.push(`<li><b>ADJ</b><span>Commissioner adjustment</span><em>${member.score.adjustment > 0 ? "+" : ""}${member.score.adjustment}</em></li>`);
  }
  return lines.length ? `<ul class="score-breakdown">${lines.join("")}</ul>` : '<p class="muted-line">No points yet.</p>';
}

function rosterLine(member) {
  const out = new Set(eliminatedIds());
  const { roster, winnerPick } = normalizePicks(member, rosterSize());
  const names = roster.length
    ? roster.map((id) => `<span class="${out.has(id) ? "castaway-out" : ""}">${escapeHtml(nameOf(id))}</span>`).join(", ")
    : "No castaways picked yet";
  return `<p class="roster-line"><small>ROSTER</small> ${names}</p><p class="roster-line"><small>WINNER PICK</small> ${winnerPick ? `<span class="${out.has(winnerPick) ? "castaway-out" : ""}">${escapeHtml(nameOf(winnerPick))}</span>` : "None yet"}</p>`;
}

function renderStandings() {
  const { league } = state;
  const board = $("#leaderboard");
  if (!league.members.length) {
    board.innerHTML = '<div class="empty-board">No teams yet. Be the first to join.</div>';
    return;
  }
  const open = new Set([...board.querySelectorAll("details[open]")].map((el) => el.dataset.member));
  const standings = computeStandings(league.members, state.results, league.scoringRules, { rosterSize: rosterSize() });
  board.innerHTML = standings.map((member) => `
    <details class="leader-detail" data-member="${escapeHtml(member.id)}"${open.has(member.id) ? " open" : ""}>
      <summary class="leader-row"><b>${pad(member.rank)}</b><span><strong>${escapeHtml(member.teamName)}</strong><small>${escapeHtml(member.playerName)}${member.id === state.user?.uid ? " · you" : ""}</small></span><em>${member.score.total} PTS</em></summary>
      <div class="leader-body">${rosterLine(member)}${breakdownHtml(member)}</div>
    </details>`).join("");
}

function renderResults() {
  const container = $("#league-tribal-results");
  const results = state.results.map(normalizeTribalResult)
    .filter((result) => Number.isInteger(result.tribalNumber) && result.tribalNumber > 0)
    .sort((a, b) => b.tribalNumber - a.tribalNumber);
  container.innerHTML = results.length ? results.map((result) => {
    const bits = [];
    if (result.individualImmunityIds.length) bits.push(`${result.individualImmunityIds.map(nameOf).map(escapeHtml).join(", ")} won immunity`);
    if (result.mergeReached) bits.push("Merge");
    if (result.soleSurvivorId) bits.push(`${escapeHtml(nameOf(result.soleSurvivorId))} is the Sole Survivor`);
    if (result.notes) bits.push(escapeHtml(result.notes));
    const who = result.votedOutId ? nameOf(result.votedOutId) : result.votedOutName;
    const headline = who ? `${escapeHtml(who)} voted out` : "Finale";
    return `<article><b>${pad(result.tribalNumber)}</b><span><strong>${headline}</strong><small>${bits.join(" · ") || "No other events recorded"}</small></span></article>`;
  }).join("") : '<div class="empty-board">No tribal results yet.</div>';
}

function castawayOptions(selected, { exclude = new Set(), placeholder }) {
  return `<option value="">${placeholder}</option>${contestants
    .filter((c) => !exclude.has(c.id) || c.id === selected)
    .map((c) => `<option value="${c.id}"${c.id === selected ? " selected" : ""}>${escapeHtml(c.name)}${exclude.has(c.id) ? " (out)" : ""}</option>`).join("")}`;
}

function updateRosterCount() {
  const checked = picksForm.querySelectorAll("input[name=roster]:checked").length;
  const size = rosterSize();
  $("#roster-count").textContent = `${checked} / ${size}`;
  const locked = state.season.rostersLocked;
  picksForm.querySelectorAll("input[name=roster]").forEach((input) => {
    const out = input.dataset.out === "true";
    // Someone who has left can be dropped from your roster, but not added.
    input.disabled = locked || (out && !input.checked) || (!input.checked && checked >= size);
  });
}

function renderPicks(member) {
  const locked = state.season.rostersLocked;
  const out = new Set(eliminatedIds());
  const key = JSON.stringify([member.id, locked, rosterSize(), [...out], member.roster, member.winnerPick]);
  if (key === picksRenderKey || (picksDirty && !locked)) return;
  picksRenderKey = key;
  if (picksDirty && locked) $("#picks-message").textContent = "Rosters just locked, so your unsaved changes weren't kept.";
  picksDirty = false;
  const { roster, winnerPick } = normalizePicks(member, rosterSize());
  const chosen = new Set(roster);
  $("#roster-options").innerHTML = '<legend class="visually-hidden">Choose your castaways</legend>' + contestants.map((c) => `
    <label class="roster-option${out.has(c.id) ? " is-out" : ""}">
      <input type="checkbox" name="roster" value="${c.id}"${chosen.has(c.id) ? " checked" : ""} data-out="${out.has(c.id)}">
      <span>${escapeHtml(c.name)}</span>
    </label>`).join("");
  const winnerSelect = $("#winner-select");
  winnerSelect.innerHTML = castawayOptions(winnerPick, { exclude: out, placeholder: "No pick yet" });
  winnerSelect.disabled = locked;
  picksForm.querySelector("button[type=submit]").disabled = locked;
  $("#roster-help").textContent = locked
    ? "Rosters are locked for the season. Your castaways keep scoring until they leave the game."
    : `Pick up to ${rosterSize()} castaways. They score for immunity wins, idols, journeys, surviving votes and more. You can change this until the game admin locks rosters.`;
  updateRosterCount();
}

// Predictions count as closed once that tribal's result is in, even if the
// game admin forgot to close them.
function openTribal() {
  const tribal = state.season.openTribal;
  if (!tribal) return null;
  return state.results.some((result) => Number(result.tribalNumber) === tribal) ? null : tribal;
}

function renderPrediction(member) {
  const tribal = openTribal();
  const out = new Set(eliminatedIds());
  const current = tribal ? normalizePicks(member).predictions[tribal] ?? null : null;
  const key = JSON.stringify([member.id, tribal, current, [...out]]);
  if (key === predictionRenderKey) return;
  predictionRenderKey = key;
  const select = $("#prediction-select");
  const button = predictionForm.querySelector("button[type=submit]");
  if (!tribal) {
    select.innerHTML = '<option value="">Closed</option>';
    select.disabled = true; button.disabled = true;
    $("#prediction-help").textContent = "Boot predictions are closed right now. They open before each tribal council.";
    return;
  }
  select.innerHTML = castawayOptions(current, { exclude: out, placeholder: "Who goes home?" });
  [...select.options].forEach((option) => { if (out.has(Number(option.value))) option.disabled = true; });
  select.disabled = false; button.disabled = false;
  $("#prediction-help").textContent = current
    ? `Tribal ${tribal}: you picked ${nameOf(current)}. You can change it until predictions close.`
    : `Tribal ${tribal}: who will be voted out? Worth ${state.league.scoringRules?.correctBoot ?? 3} points if you're right.`;
}

function renderPanel() {
  const member = myMember();
  $("#join-section").hidden = Boolean(member);
  $("#picks-section").hidden = !member;
  if (member) {
    $("#my-team-name").textContent = member.teamName;
    renderPicks(member);
    renderPrediction(member);
  }
}

function render() {
  const { league } = state;
  if (!league) return;
  $("#league-title").textContent = league.name;
  $("#league-code").textContent = code;
  $("#league-status").textContent = league.status;
  $("#league-content").hidden = false;
  $("#roster-size-note").textContent = `ROSTERS OF ${rosterSize()}`;
  $("#league-scoring-rules").innerHTML = scoringRowsHtml(league.scoringRules);
  const adminLink = $("#admin-link");
  adminLink.hidden = !state.user || league.commissionerUid !== state.user.uid;
  adminLink.href = `/admin.html?code=${code}`;
  renderSeasonBanner();
  renderStandings();
  renderResults();
  renderPanel();
}

if (!code) errorEl.textContent = "No league code was supplied.";
else subscribeLeague(code, (league) => { state.league = league; errorEl.textContent = ""; render(); }, (error) => { errorEl.textContent = error.message; });

subscribeTribalResults((results) => { state.results = results; render(); }, (error) => {
  $("#league-tribal-results").innerHTML = `<div class="dash-error">${escapeHtml(error.message)}</div>`;
});
subscribeSeason((season) => { state.season = season; render(); }, (error) => { errorEl.textContent = error.message; });

observeUser((user) => {
  state.user = user;
  picksRenderKey = ""; predictionRenderKey = ""; picksDirty = false;
  authButton.textContent = user ? `Sign out · ${user.displayName || user.email}` : "Continue with Google";
  $("#league-user-note").textContent = user ? `Signed in as ${user.displayName || user.email}` : "Google sign-in required";
  render();
});

authButton.addEventListener("click", async () => {
  try { if (currentUser()) await signOut(); else await signInWithGoogle(); }
  catch (error) { errorEl.textContent = error.message; }
});

$("#copy-code").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText(code); $("#copy-code").lastChild.textContent = " ✓"; }
  catch { /* Clipboard can be blocked; the code is visible anyway. */ }
});

$("#member-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const message = $("#member-message");
  const button = event.target.querySelector("button[type=submit]");
  button.disabled = true;
  try { await joinLeague(code, $("#team-name").value); message.textContent = "You're in. Now pick your roster."; event.target.reset(); }
  catch (error) { message.textContent = error.message; }
  finally { button.disabled = false; }
});

picksForm.addEventListener("change", (event) => {
  picksDirty = true;
  if (event.target.name === "roster") updateRosterCount();
});

picksForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const message = $("#picks-message");
  const button = picksForm.querySelector("button[type=submit]");
  button.disabled = true;
  message.textContent = "Saving…";
  try {
    const picks = validatePicks({
      roster: [...picksForm.querySelectorAll("input[name=roster]:checked")].map((input) => Number(input.value)),
      winnerPick: $("#winner-select").value,
    }, { rosterSize: rosterSize(), castawayIds, eliminatedIds: eliminatedIds(), previous: myMember() || {} });
    await saveMyPicks(code, picks);
    picksDirty = false;
    message.textContent = "Saved.";
  } catch (error) {
    message.textContent = /permission/i.test(error.message) ? "Rosters are locked, so this change wasn't saved." : error.message;
  } finally { button.disabled = state.season.rostersLocked; }
});

predictionForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const message = $("#prediction-message");
  const button = predictionForm.querySelector("button[type=submit]");
  button.disabled = true;
  message.textContent = "Saving…";
  try {
    const { tribalNumber, castawayId } = validatePrediction(openTribal(), $("#prediction-select").value, {
      openTribal: openTribal(), castawayIds, eliminatedIds: eliminatedIds(),
    });
    await saveMyPrediction(code, tribalNumber, castawayId);
    message.textContent = `Locked in: ${nameOf(castawayId)}.`;
  } catch (error) {
    message.textContent = /permission/i.test(error.message) ? "Predictions just closed, so this wasn't saved." : error.message;
  } finally { button.disabled = !openTribal(); }
});
