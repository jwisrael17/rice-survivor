import { auth, db, functions } from "./firebase-config.js";
import {
  GoogleAuthProvider,
  browserLocalPersistence,
  onAuthStateChanged,
  setPersistence,
  signInWithPopup,
  signOut as firebaseSignOut,
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js";
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js";
import { httpsCallable } from "https://www.gstatic.com/firebasejs/12.19.0/firebase-functions.js";
import { defaultScoringRules, normalizeScoringRules } from "./scoring.js";
import { DEFAULT_ROSTER_SIZE, MAX_ROSTER_SIZE, MIN_ROSTER_SIZE, RESULT_LIST_FIELDS } from "./game-engine.js";

export { defaultScoringRules };

const provider = new GoogleAuthProvider();
provider.setCustomParameters({ prompt: "select_account" });
setPersistence(auth, browserLocalPersistence).catch(() => {});

export const observeUser = (callback) => onAuthStateChanged(auth, callback);
export const currentUser = () => auth.currentUser;
export const signOut = () => firebaseSignOut(auth);

export async function signInWithGoogle() {
  try {
    const result = await signInWithPopup(auth, provider);
    return result.user;
  } catch (error) {
    const storageError = [
      "auth/missing-initial-state",
      "auth/popup-blocked",
      "auth/web-storage-unsupported",
    ].includes(error?.code) || /missing initial state|sessionStorage|storage-partitioned/i.test(error?.message || "");

    if (storageError) {
      throw new Error(
        "This browser could not complete Google sign-in. Open the site in Safari or Chrome and try again."
      );
    }
    if (error?.code === "auth/popup-closed-by-user" || error?.code === "auth/cancelled-popup-request") {
      throw new Error("Google sign-in was cancelled. Please try again and keep the sign-in window open.");
    }
    throw error;
  }
}

export async function requireGoogleUser() {
  // Right after a page loads, Firebase may still be restoring the saved
  // session. Wait for it so we don't open a second Google sign-in.
  await auth.authStateReady();
  if (auth.currentUser) return auth.currentUser;
  return signInWithGoogle();
}

function makeCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return Array.from({ length: 6 }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
}

export async function createLeague(name, scoringRules = defaultScoringRules, { rosterSize = DEFAULT_ROSTER_SIZE } = {}) {
  const size = Number(rosterSize);
  if (!Number.isInteger(size) || size < MIN_ROSTER_SIZE || size > MAX_ROSTER_SIZE) {
    throw new Error(`Roster size must be a whole number from ${MIN_ROSTER_SIZE} to ${MAX_ROSTER_SIZE}.`);
  }
  const user = await requireGoogleUser();
  const cleanName = String(name || "").trim().slice(0, 32);
  if (cleanName.length < 2) throw new Error("Enter a league name.");
  const cleanScoringRules = normalizeScoringRules(scoringRules);

  for (let attempt = 0; attempt < 8; attempt += 1) {
    const code = makeCode();
    const leagueRef = doc(db, "leagues", code);
    try {
      await runTransaction(db, async (transaction) => {
        if ((await transaction.get(leagueRef)).exists()) throw new Error("CODE_COLLISION");
        transaction.set(leagueRef, {
          code,
          name: cleanName,
          commissionerUid: user.uid,
          commissionerName: user.displayName || user.email || "Commissioner",
          status: "Preseason",
          scoringRules: cleanScoringRules,
          rosterSize: size,
          createdAt: serverTimestamp(),
        });
        transaction.set(doc(db, "users", user.uid, "leagues", code), {
          code,
          name: cleanName,
          role: "commissioner",
          joinedAt: serverTimestamp(),
        });
      });
      return { code, name: cleanName };
    } catch (error) {
      if (error.message !== "CODE_COLLISION") throw error;
    }
  }
  throw new Error("Could not generate a league code. Please try again.");
}

export async function joinLeague(code, teamName) {
  const user = await requireGoogleUser();
  const cleanCode = String(code || "").trim().toUpperCase();
  const cleanTeam = String(teamName || "").trim().slice(0, 32);
  if (!/^[A-Z2-9]{6}$/.test(cleanCode)) throw new Error("Enter a valid six-character invite code.");
  if (cleanTeam.length < 2) throw new Error("Enter a fantasy team name.");
  const leagueRef = doc(db, "leagues", cleanCode);
  const memberRef = doc(db, "leagues", cleanCode, "members", user.uid);
  const league = await getDoc(leagueRef);
  if (!league.exists()) throw new Error("League not found. Check the invite code.");
  await runTransaction(db, async (transaction) => {
    const existing = await transaction.get(memberRef);
    if (existing.exists()) {
      // Already in the league: only the team name can change here. Points,
      // picks and predictions are left exactly as they are.
      transaction.update(memberRef, { teamName: cleanTeam, updatedAt: serverTimestamp() });
    } else {
      transaction.set(memberRef, {
        uid: user.uid,
        playerName: user.displayName || user.email || "Player",
        email: user.email || "",
        teamName: cleanTeam,
        points: 0,
        joinedAt: serverTimestamp(),
      });
    }
    transaction.set(doc(db, "users", user.uid, "leagues", cleanCode), {
      code: cleanCode,
      name: league.data().name,
      role: league.data().commissionerUid === user.uid ? "commissioner" : "member",
      joinedAt: serverTimestamp(),
    }, { merge: true });
  });
  return { code: cleanCode };
}

export async function getLeague(code) {
  const snapshot = await getDoc(doc(db, "leagues", String(code).toUpperCase()));
  if (!snapshot.exists()) throw new Error("League not found.");
  return { id: snapshot.id, ...snapshot.data() };
}

export function subscribeLeague(code, callback, onError) {
  const cleanCode = String(code).toUpperCase();
  let league = null;
  let members = [];
  const emit = () => league && callback({ ...league, members });
  const stopLeague = onSnapshot(doc(db, "leagues", cleanCode), (snapshot) => {
    if (!snapshot.exists()) return onError?.(new Error("League not found."));
    league = { id: snapshot.id, ...snapshot.data() };
    emit();
  }, onError);
  const stopMembers = onSnapshot(query(collection(db, "leagues", cleanCode, "members"), orderBy("points", "desc")), (snapshot) => {
    members = snapshot.docs.map((item) => ({ id: item.id, ...item.data() }));
    emit();
  }, onError);
  return () => { stopLeague(); stopMembers(); };
}

export async function listMyLeagues() {
  const user = await requireGoogleUser();
  const snapshot = await getDocs(collection(db, "users", user.uid, "leagues"));
  return snapshot.docs.map((item) => ({ id: item.id, ...item.data() }));
}

export async function adjustMemberScore(code, memberId, delta) {
  const amount = Number(delta);
  if (!Number.isInteger(amount) || Math.abs(amount) > 100) throw new Error("Invalid score change.");
  await updateDoc(doc(db, "leagues", code, "members", memberId), { points: increment(amount) });
}

export async function setMemberScore(code, memberId, points) {
  if (points === null || points === undefined || String(points).trim() === "") throw new Error("Enter an adjustment (use 0 for none).");
  const amount = Number(points);
  if (!Number.isInteger(amount) || amount < -9999 || amount > 99999) throw new Error("Enter a valid whole-number score.");
  await updateDoc(doc(db, "leagues", code, "members", memberId), { points: amount });
}

export async function updateScoringRules(code, scoringRules) {
  await updateDoc(doc(db, "leagues", code), { scoringRules: normalizeScoringRules(scoringRules) });
}

export async function updateRosterSize(code, size) {
  const value = Number(size);
  if (!Number.isInteger(value) || value < MIN_ROSTER_SIZE || value > MAX_ROSTER_SIZE) {
    throw new Error(`Roster size must be a whole number from ${MIN_ROSTER_SIZE} to ${MAX_ROSTER_SIZE}.`);
  }
  await updateDoc(doc(db, "leagues", code), { rosterSize: value });
}

// Your own roster and Sole Survivor pick. Validate with validatePicks first;
// Firestore rules also refuse this once the game admin locks rosters.
export async function saveMyPicks(code, { roster, winnerPick }) {
  const user = await requireGoogleUser();
  await updateDoc(doc(db, "leagues", code, "members", user.uid), {
    roster,
    winnerPick: winnerPick ?? null,
    updatedAt: serverTimestamp(),
  });
}

// Your boot prediction for the tribal that is open. Firestore rules refuse
// any other tribal number.
export async function saveMyPrediction(code, tribalNumber, castawayId) {
  const user = await requireGoogleUser();
  await updateDoc(doc(db, "leagues", code, "members", user.uid), {
    [`predictions.${tribalNumber}`]: castawayId,
    updatedAt: serverTimestamp(),
  });
}

// Site-wide season controls, set from the game admin page.
export const defaultSeasonState = Object.freeze({ rostersLocked: false, openTribal: null });

export function subscribeSeason(callback, onError) {
  return onSnapshot(doc(db, "season", "current"), (snapshot) => {
    const data = snapshot.exists() ? snapshot.data() : {};
    callback({
      rostersLocked: data.rostersLocked === true,
      openTribal: Number.isInteger(data.openTribal) ? data.openTribal : null,
    });
  }, onError);
}

export async function updateSeasonState(changes) {
  const update = {};
  if ("rostersLocked" in changes) update.rostersLocked = changes.rostersLocked === true;
  if ("openTribal" in changes) {
    const n = changes.openTribal === null || changes.openTribal === "" ? null : Number(changes.openTribal);
    if (n !== null && (!Number.isInteger(n) || n < 1 || n > 99)) throw new Error("Enter a valid tribal number.");
    update.openTribal = n;
  }
  update.updatedAt = serverTimestamp();
  await setDoc(doc(db, "season", "current"), update, { merge: true });
}

export async function updateLeagueStatus(code, status) {
  await updateDoc(doc(db, "leagues", code), { status: String(status).slice(0, 30) });
}

export async function unlockSiteAdmin(pin) {
  await requireGoogleUser();
  const unlock = httpsCallable(functions, "unlockSiteAdmin");
  const result = await unlock({ pin: String(pin || "") });
  return result.data;
}

export async function hasActiveAdminSession() {
  const user = auth.currentUser;
  if (!user) return false;
  const snapshot = await getDoc(doc(db, "adminSessions", user.uid));
  const expiresAt = snapshot.data()?.expiresAt;
  return snapshot.exists() && expiresAt?.toMillis?.() > Date.now();
}

export async function listAllLeagueDetails() {
  const leagues = await getDocs(collection(db, "leagues"));
  return Promise.all(leagues.docs.map(async (leagueSnapshot) => {
    const members = await getDocs(collection(db, "leagues", leagueSnapshot.id, "members"));
    return {
      id: leagueSnapshot.id,
      ...leagueSnapshot.data(),
      members: members.docs.map((member) => ({ id: member.id, ...member.data() })),
    };
  }));
}

export function subscribeTribalResults(callback, onError) {
  return onSnapshot(query(collection(db, "tribalResults"), orderBy("tribalNumber", "desc")), (snapshot) => {
    callback(snapshot.docs.map((result) => ({ id: result.id, ...result.data() })));
  }, onError);
}

const idOrNull = (value) => {
  const id = Number(value);
  return value !== "" && value !== null && value !== undefined && Number.isInteger(id) && id > 0 ? id : null;
};
const idList = (value) => [...new Set((Array.isArray(value) ? value : []).map(idOrNull).filter(Boolean))].sort((a, b) => a - b);

export async function saveTribalResult(result) {
  const tribalNumber = Number(result.tribalNumber);
  if (!Number.isInteger(tribalNumber) || tribalNumber < 1 || tribalNumber > 99) throw new Error("Enter a valid tribal number.");
  const votedOutId = idOrNull(result.votedOutId);
  const soleSurvivorId = idOrNull(result.soleSurvivorId);
  if (!votedOutId && !soleSurvivorId) throw new Error("Choose who was voted out (or, for the finale, the Sole Survivor).");
  const record = {
    tribalNumber,
    votedOutId,
    votedOutName: String(result.votedOutName || "").slice(0, 80),
    firemakingWinnerId: idOrNull(result.firemakingWinnerId),
    soleSurvivorId,
    soleSurvivorName: String(result.soleSurvivorName || "").slice(0, 80),
    mergeReached: Boolean(result.mergeReached),
    notes: String(result.notes || "").trim().slice(0, 500),
    updatedAt: serverTimestamp(),
    updatedBy: auth.currentUser?.uid || "",
  };
  for (const { field } of RESULT_LIST_FIELDS) record[field] = idList(result[field]);
  // A full overwrite (not a merge) so fields from the older form can't linger
  // and be counted twice.
  await setDoc(doc(db, "tribalResults", `tribal-${String(tribalNumber).padStart(2, "0")}`), record);
}

export async function deleteTribalResult(resultId) {
  await deleteDoc(doc(db, "tribalResults", resultId));
}
