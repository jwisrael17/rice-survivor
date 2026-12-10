import {
  adjustMemberScore,
  getLeague,
  observeUser,
  setMemberScore,
  signInWithGoogle,
  subscribeLeague,
  subscribeTribalResults,
  updateLeagueStatus,
  updateRosterSize,
  updateScoringRules,
} from "./firebase-data.js";
import { DEFAULT_ROSTER_SIZE, computeStandings } from "./game-engine.js";
import { readScoringForm, resolveScoringRules, scoringInputsHtml } from "./scoring.js";

const code = new URLSearchParams(location.search).get("code")?.toUpperCase() || "";
const loginCard = document.querySelector("#login-card");
const dashboard = document.querySelector("#admin-dashboard");
const message = document.querySelector("#login-message");
const scoringForm = document.querySelector("#scoring-rules-form");
document.querySelector("#back-link").href = code ? `/league.html?code=${code}` : "/";
let stopLeague = null;
let scoringFormInitialized = false;

const escapeHtml = (value) => String(value).replace(/[&<>'"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" }[char]));

let latestLeague = null;
let latestResults = [];

function renderMembers() {
  if (!latestLeague) return;
  const table = document.querySelector("#admin-table");
  const standings = computeStandings(latestLeague.members, latestResults, latestLeague.scoringRules, { rosterSize: latestLeague.rosterSize ?? DEFAULT_ROSTER_SIZE });
  table.innerHTML = standings.length
    ? `<div class="admin-row admin-row-head"><span>TEAM / PLAYER</span><span>AUTO + ADJUSTMENT = TOTAL</span><span>ADJUST</span></div>${standings.map((member) => `<div class="admin-row"><span><strong>${escapeHtml(member.teamName)}</strong><small>${escapeHtml(member.playerName)} · ${member.score.autoPoints} auto + ${member.score.adjustment} adj = <b class="inline-total">${member.score.total}</b></small></span><label class="score-total"><span class="visually-hidden">Adjustment for ${escapeHtml(member.teamName)}</span><input type="number" value="${Number(member.points) || 0}" data-score-input="${escapeHtml(member.id)}"><button data-set-score="${escapeHtml(member.id)}">Save</button></label><span class="score-actions"><button data-id="${escapeHtml(member.id)}" data-delta="-1" title="Subtract one point">−</button><button data-id="${escapeHtml(member.id)}" data-delta="1" title="Add one point">+</button></span></div>`).join("")}`
    : `<div class="empty-board">No one has joined this league yet.</div>`;
}

function renderScoringRules(rules) {
  // Only fill the form once so a live update never overwrites unsaved edits.
  if (scoringFormInitialized) return;
  document.querySelector("#admin-scoring-inputs").innerHTML = scoringInputsHtml(resolveScoringRules(rules), "admin-score");
  scoringFormInitialized = true;
}

async function authorize(user) {
  if (!user || !code) { loginCard.hidden = false; dashboard.hidden = true; return; }
  try {
    const league = await getLeague(code);
    if (league.commissionerUid !== user.uid) throw new Error("This Google account is not the commissioner of this league.");
    loginCard.hidden = true; dashboard.hidden = false; message.textContent = "";
    document.querySelector("#admin-title").textContent = league.name;
    document.querySelector("#status-select").value = league.status;
    stopLeague?.();
    stopLeague = subscribeLeague(code, (liveLeague) => {
      document.querySelector("#status-select").value = liveLeague.status;
      renderScoringRules(liveLeague.scoringRules);
      const rosterInput = document.querySelector("#roster-size-input");
      if (document.activeElement !== rosterInput) rosterInput.value = liveLeague.rosterSize ?? DEFAULT_ROSTER_SIZE;
      latestLeague = liveLeague;
      renderMembers();
    }, (error) => { message.textContent = error.message; });
  } catch (error) { loginCard.hidden = false; dashboard.hidden = true; message.textContent = error.message; }
}

observeUser(authorize);
subscribeTribalResults((results) => { latestResults = results; renderMembers(); }, (error) => { message.textContent = error.message; });

document.querySelector("#roster-size-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const status = document.querySelector("#roster-size-message");
  try { await updateRosterSize(code, document.querySelector("#roster-size-input").value); status.textContent = "Roster size saved."; }
  catch (error) { status.textContent = error.message; }
});
document.querySelector("#admin-login").addEventListener("click", async () => { try { await signInWithGoogle(); } catch (error) { message.textContent = error.message; } });

document.querySelector("#admin-table").addEventListener("click", async (event) => {
  const adjustButton = event.target.closest("[data-id]");
  const saveButton = event.target.closest("[data-set-score]");
  const button = adjustButton || saveButton;
  if (!button) return;
  button.disabled = true;
  try {
    if (adjustButton) await adjustMemberScore(code, adjustButton.dataset.id, Number(adjustButton.dataset.delta));
    if (saveButton) {
      const input = document.querySelector(`[data-score-input="${CSS.escape(saveButton.dataset.setScore)}"]`);
      await setMemberScore(code, saveButton.dataset.setScore, input.value);
    }
    message.textContent = "";
  } catch (error) { message.textContent = error.message; button.disabled = false; }
});

scoringForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const submit = event.target.querySelector("button[type='submit']");
  const scoringMessage = document.querySelector("#scoring-message");
  submit.disabled = true;
  try {
    await updateScoringRules(code, readScoringForm(event.target));
    scoringMessage.textContent = "Point values saved.";
  } catch (error) { scoringMessage.textContent = error.message; }
  finally { submit.disabled = false; }
});

document.querySelector("#status-select").addEventListener("change", async (event) => {
  try { await updateLeagueStatus(code, event.target.value); }
  catch (error) { message.textContent = error.message; }
});
