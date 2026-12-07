const tg = window.Telegram && window.Telegram.WebApp;
if (tg) { tg.ready(); tg.expand(); if (tg.disableVerticalSwipes) tg.disableVerticalSwipes(); }

const PIECES = "https://cdn.jsdelivr.net/gh/lichess-org/lila@master/public/piece/cburnett/";
const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9 };
const START = 600000; // 10 minutes
const game = new Chess();
const $ = id => document.getElementById(id);
const img = (c, t, cls = "pc") => `<img class="${cls}" src="${PIECES}${c}${t.toUpperCase()}.svg" alt="">`;
const escapeHtml = value => String(value || "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

let flipped = false, sel = null, targets = [], last = null, over = false;
let clocks = { w: START, b: START }, lastTick = Date.now();
let mode = "none";
let onlineColor = null;
let onlineGame = null;
let onlineSession = null;
let onlineNames = { w: "White", b: "Black" };
let replay = null;
let puzzleIndex = 0;
let computer = null;
let computerTimer = null;
let dashboardRequest = 0;
let historyFilter = "all";

// ---- sound ----
let ac;
function beep(f, d = 0.07) {
  try {
    ac = ac || new (window.AudioContext || window.webkitAudioContext)();
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = "triangle"; o.frequency.value = f;
    g.gain.setValueAtTime(0.18, ac.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + d);
    o.connect(g); g.connect(ac.destination); o.start(); o.stop(ac.currentTime + d);
  } catch (e) {}
}

// ---- render ----
function render() {
  const bd = game.board(), turn = game.turn(), check = game.in_check();
  let html = "";
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
    const row = flipped ? 7 - r : r, col = flipped ? 7 - c : c;
    const name = "abcdefgh"[col] + (8 - row), p = bd[row][col];
    let cls = "sq " + ((row + col) % 2 ? "d" : "l");
    if (last && (last.from === name || last.to === name)) cls += " last";
    if (sel === name) cls += " sel";
    if (check && p && p.type === "k" && p.color === turn) cls += " chk";
    const t = targets.find(m => m.to === name);
    if (t) cls += " t" + (p || t.flags.includes("e") ? " x" : "");
    html += `<div class="${cls}" data-sq="${name}">`
      + (c === 0 ? `<span class="co r">${8 - row}</span>` : "")
      + (r === 7 ? `<span class="co f">${"abcdefgh"[col]}</span>` : "")
      + (p ? img(p.color, p.type) : "") + `</div>`;
  }
  $("board").innerHTML = html;
  bars(); moves();
}

function captured() {
  const got = { w: [], b: [] }; // pieces captured BY that color
  game.history({ verbose: true }).forEach(m => { if (m.captured) got[m.color].push(m.captured); });
  return got;
}

function bars() {
  const bottom = flipped ? "b" : "w", top = bottom === "w" ? "b" : "w";
  const got = captured();
  const score = c => got[c].reduce((s, t) => s + VAL[t], 0);
  const fill = (id, c) => {
    const o = c === "w" ? "b" : "w";
    const diff = score(c) - score(o);
    const icons = got[c].sort((a, b) => VAL[a] - VAL[b]).map(t => img(o, t, "")).join("");
    const ms = Math.max(0, clocks[c]), s = Math.ceil(ms / 1000);
    const clockRunning = mode === "online" ? onlineGame?.last_move_ms != null : mode === "pass" && game.history().length > 0;
    const active = !over && clockRunning && game.turn() === c;
    const identity = id === "bot" ? (window.ChessMiniSupabase && window.ChessMiniSupabase.getIdentity()) : null;
    const matchNames = mode === "online" || mode === "replay";
    const bottomName = matchNames
      ? onlineNames[c]
      : (identity && identity.first_name ? identity.first_name : (c === "w" ? "White" : "Black"));
    const avatar = identity && identity.photo_url
      ? `<img class="avatar" src="${escapeHtml(identity.photo_url)}" alt="">`
      : img(c, "k", "");
    const name = mode === "computer" ? (c === "w" ? "You" : "Computer") : matchNames
      ? bottomName
      : (id === "bot" && identity ? bottomName : (c === "w" ? "White" : "Black"));
    const canAddOpponent = mode === "online" && onlineGame?.status === "active" && c !== onlineColor
      && onlineGame.black_id && window.ChessMiniSupabase.usesSecureGameService;
    $(id).innerHTML = `<div class="who"><div class="av">${img(c, "k", "")}</div><div>
      <div class="nm">${escapeHtml(name)}</div>
      <div class="cap">${icons}${diff > 0 ? `<span>+${diff}</span>` : ""}</div></div></div>
      ${canAddOpponent ? `<button class="opponent-friend" data-add-opponent></button>` : ""}
      <div class="clk${active ? " on" : ""}${s <= 20 && active ? " low" : ""}" data-c="${c}">${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}</div>`;
    const friendButton = $(id).querySelector("[data-add-opponent]");
    if (friendButton) {
      updateOpponentButton(friendButton);
      friendButton.onclick = requestOpponent;
    }
    if (identity && identity.photo_url) {
      $(id).querySelector(".av").innerHTML = avatar;
      const photo = $(id).querySelector(".avatar");
      if (photo) photo.onerror = () => { photo.outerHTML = img(c, "k", ""); };
    }
  };
  fill("top", top); fill("bot", bottom);
}

function moves() {
  const h = game.history();
  let out = "";
  for (let i = 0; i < h.length; i += 2)
    out += `<span><span class="n">${i / 2 + 1}.</span> <b>${h[i]}</b> ${h[i + 1] ? `<b>${h[i + 1]}</b>` : ""}</span>`;
  const el = $("moves");
  el.innerHTML = out || "Moves will show here. White starts.";
  el.scrollLeft = el.scrollWidth;
}

// ---- play ----
let drag = null;
$("board").addEventListener("pointerdown", e => {
  const s = e.target.closest(".sq");
  if (!s || over) return;
  const name = s.dataset.sq;
  tap(name);
  if (sel !== name) return;
  const src = document.querySelector(`.sq[data-sq="${name}"] .pc`);
  if (!src) return;
  const g = src.cloneNode();
  g.className = "ghost";
  g.style.width = src.offsetWidth * 1.15 + "px";
  document.body.appendChild(g);
  src.style.opacity = 0.3;
  drag = { g, from: name };
  moveGhost(e);
});
function moveGhost(e) {
  if (!drag) return;
  drag.g.style.left = e.clientX + "px";
  drag.g.style.top = e.clientY + "px";
}
addEventListener("pointermove", moveGhost);
addEventListener("pointerup", e => {
  if (!drag) return;
  const { g, from } = drag; drag = null; g.remove();
  const el = document.elementFromPoint(e.clientX, e.clientY);
  const s = el && el.closest && el.closest(".sq");
  if (s && s.dataset.sq !== from && targets.some(m => m.to === s.dataset.sq)) tap(s.dataset.sq);
  else render();
});

function tap(name) {
  if (mode === "none" || mode === "replay") return;
  if (mode === "computer" && game.turn() === "b") return;
  const p = game.get(name);
  if (mode === "online") {
    if (!canMoveOnline()) {
      if (sel) { sel = null; targets = []; render(); }
      return;
    }
  }
  if (sel) {
    const ms = targets.filter(m => m.to === name);
    if (ms.length) {
      if (ms[0].flags.includes("p")) return askPromo(sel, name);
      return play(sel, name);
    }
  }
  if (p && p.color === game.turn()) { sel = name; targets = game.moves({ square: name, verbose: true }); }
  else { sel = null; targets = []; }
  render();
}

function askPromo(from, to) {
  const c = game.turn();
  $("card").innerHTML = `<h2>Promote to</h2><p>Pick a piece</p><div class="promo">`
    + ["q", "r", "b", "n"].map(t => `<button data-p="${t}">${img(c, t, "")}</button>`).join("") + `</div>`;
  $("ov").hidden = false;
  $("card").onclick = e => {
    const b = e.target.closest("button");
    if (!b) return;
    $("ov").hidden = true; $("card").onclick = null;
    play(from, to, b.dataset.p);
  };
}

function canMoveOnline() {
  return !over && onlineGame?.status === "active" && !onlineSession.saving
    && !onlineSession.needsSync && game.turn() === onlineColor && clocks[onlineColor] > 0;
}

function play(from, to, promo) {
  if (mode === "online" && !canMoveOnline()) return;
  const now = Date.now();
  const turn = game.turn();
  if (mode === "online" && onlineGame.last_move_ms != null) {
    clocks[turn] = Math.max(0, clocks[turn] - Math.max(0, now - lastTick));
    lastTick = now;
    if (clocks[turn] === 0) return finishOnTime(turn);
  }
  const move = game.move({ from, to, promotion: promo || "q" });
  if (!move) return;
  sel = null; targets = [];
  if (mode === "online") {
    const ending = gameEnding();
    const position = {
      fen: game.fen(),
      pgn: game.pgn(),
      last_move_ms: now
    };
    game.undo();
    render();
    saveOnlineGame(position, ending, { type: "move", from, to, promotion: move.promotion }).then(saved => {
      if (saved) playMoveFeedback(move);
    });
    return;
  }

  if (mode === "puzzle" && !game.in_checkmate()) {
    game.undo();
    $("practice-note").textContent = "Try another move. You have mate in one.";
    render();
    return;
  }
  if (game.history().length === 1) lastTick = now;
  last = { from, to };
  render();
  playMoveFeedback(move);
  if (mode === "puzzle") return solvedPuzzle();
  if (mode === "computer") {
    if (!checkEnd(false) && game.turn() === "b") requestComputerMove();
    else $("practice-note").textContent = "You play White.";
    return;
  }
  if (!checkEnd()) window.ChessMiniSupabase?.queueSave(game.pgn(), clocks.w, clocks.b);
}

function playMoveFeedback(move) {
  beep(move.captured ? 330 : 520);
  if (game.in_check()) setTimeout(() => beep(760, 0.12), 90);
  if (tg && tg.HapticFeedback) tg.HapticFeedback.impactOccurred("light");
}

function gameEnding() {
  const winner = game.turn() === "w" ? "Black" : "White";
  if (game.in_checkmate()) return ["Checkmate", winner + " wins", winner.toLowerCase()];
  if (game.in_stalemate()) return ["Draw", "Stalemate", "draw"];
  if (game.in_threefold_repetition()) return ["Draw", "Threefold repetition", "draw"];
  if (game.insufficient_material()) return ["Draw", "Not enough material", "draw"];
  if (game.in_draw()) return ["Draw", "50-move rule", "draw"];
  return null;
}

function checkEnd(persistResult = true) {
  const ending = gameEnding();
  if (!ending) return false;
  finish(ending[0], ending[1], persistResult);
  return true;
}

function finish(title, sub, persistResult = true) {
  if (over) return;
  over = true; beep(240, 0.3); bars();
  $("card").innerHTML = `<h2>${title}</h2><p>${sub}</p><button class="btn g" id="again">New game</button>`;
  $("card").onclick = e => { if (e.target.id === "again") showStartScreen(); };
  $("ov").hidden = false;
  if (persistResult) window.ChessMiniSupabase?.clearGame(true);
}

function finishOnTime(color) {
  const winner = color === "w" ? "Black" : "White";
  const ending = ["Time out", winner + " wins on time", winner.toLowerCase()];
  if (mode === "online") {
    if (!onlineSession.timeoutAttempted) {
      onlineSession.timeoutAttempted = true;
      saveOnlineGame({}, ending, { type: "timeout" });
    }
  } else {
    finish(ending[0], ending[1]);
  }
}

function reset() {
  if (["online", "puzzle", "computer"].includes(mode)) {
    showStartScreen();
    return;
  }
  game.reset(); sel = null; targets = []; last = null; over = false;
  clocks = { w: START, b: START }; lastTick = Date.now();
  $("ov").hidden = true; $("card").onclick = null; render();
  const persist = window.ChessMiniSupabase;
  if (persist) persist.clearGame(false);
}

// ---- clock ----
setInterval(() => {
  const now = Date.now(), dt = now - lastTick; lastTick = now;
  if (over || (mode !== "pass" && mode !== "online")) return;
  const c = game.turn();
  if (mode === "online") {
    if (onlineGame?.status !== "active" || onlineGame.last_move_ms == null
      || onlineSession.saving || onlineSession.needsSync) return;
  } else if (game.history().length === 0) return;
  clocks[c] -= dt;
  if (clocks[c] <= 0) {
    clocks[c] = 0;
    return finishOnTime(c);
  }
  const el = document.querySelector(`.clk[data-c="${c}"]`);
  if (el) { const s = Math.ceil(clocks[c] / 1000); el.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; el.classList.toggle("low", s <= 20); }
}, 200);

// ---- buttons ----
$("flip").onclick = () => { flipped = !flipped; render(); };
const THEMES = [["#ebecd0", "#739552"], ["#f0d9b5", "#b58863"], ["#dee3e6", "#8ca2ad"]];
let th = 0;
try { th = +localStorage.getItem("th") || 0; } catch (e) {}
function applyTheme() {
  const r = document.documentElement.style;
  r.setProperty("--l", THEMES[th][0]); r.setProperty("--d", THEMES[th][1]);
  try { localStorage.setItem("th", th); } catch (e) {}
}
$("theme").onclick = () => { th = (th + 1) % THEMES.length; applyTheme(); };
applyTheme();
$("new").onclick = reset;
$("resign").onclick = () => {
  if (over || (mode !== "online" && !game.history().length)) return;
  const resigned = mode === "online" ? onlineColor : game.turn();
  const message = (resigned === "w" ? "White" : "Black") + " resigned";
  if (mode === "online") {
    const winner = resigned === "w" ? "black" : "white";
    saveOnlineGame({}, ["Resigned", message, winner], { type: "resign" });
  } else {
    finish("Resigned", message);
  }
};

async function restorePlayerGame() {
  const persist = window.ChessMiniSupabase;
  if (!persist || !persist.getIdentity()) { render(); return; }
  try {
    const saved = await persist.upsertAndLoad();
    if (saved && saved.current_pgn) {
      if (game.load_pgn(saved.current_pgn)) {
        clocks.w = saved.clock_w == null ? START : Number(saved.clock_w);
        clocks.b = saved.clock_b == null ? START : Number(saved.clock_b);
        const history = game.history({ verbose: true });
        if (history.length) {
          const move = history[history.length - 1];
          last = { from: move.from, to: move.to };
        }
        lastTick = Date.now();
      }
    }
  } catch (e) {}
  render();
  if (game.history().length) checkEnd(false);
}

function showStartScreen() {
  mode = "none";
  stopComputer();
  $("practice-note").hidden = true;
  $("new").textContent = "New game";
  document.querySelector(".app").classList.remove("practice-mode");
  replay = null;
  $("game-controls").hidden = false;
  $("replay-controls").hidden = true;
  $("replay-analysis").hidden = true;
  $("replay-copy").hidden = true;
  $("replay-copy").value = "";
  onlineColor = null;
  onlineGame = null;
  onlineSession = null;
  window.ChessMiniSupabase?.unsubscribeGame();
  setOnlineNotice();
  over = false;
  game.reset();
  sel = null; targets = []; last = null;
  clocks = { w: START, b: START }; lastTick = Date.now();
  showDashboard("home");
  render();
}

function showGameScreen() {
  dashboardRequest++;
  $("dashboard").hidden = true;
  $("game-screen").hidden = false;
  window.scrollTo(0, 0);
}

function avatarHTML(identity) {
  const initial = escapeHtml(Array.from(identity.first_name || "Chess")[0].toUpperCase());
  const photo = /^https:\/\//i.test(identity.photo_url || "") ? escapeHtml(identity.photo_url) : "";
  return `<span aria-hidden="true">${initial}</span>${photo ? `<img src="${photo}" alt="" referrerpolicy="no-referrer">` : ""}`;
}

function showDashboard(page, profileTab = "overview") {
  const request = ++dashboardRequest;
  const persist = window.ChessMiniSupabase;
  const identity = persist?.getIdentity();
  const online = Boolean(identity && persist.usesSecureGameService);
  $("game-screen").hidden = true;
  $("dashboard").hidden = false;
  $("ov").hidden = true;
  $("card").onclick = null;
  $("dashboard-account").hidden = !online;
  if (online && !$("dashboard-account").childNodes.length) {
    $("dashboard-account").innerHTML = avatarHTML(identity);
    const photo = $("dashboard-account").querySelector("img");
    if (photo) photo.onerror = () => photo.remove();
  }
  $("dashboard-nav").hidden = !identity;
  $("dashboard-nav").querySelectorAll("[data-page]").forEach(button => {
    button.hidden = ["profile", "friends"].includes(button.dataset.page) && !online;
    if (button.dataset.page === page) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
  window.scrollTo(0, 0);
  const content = $("dashboard-content");
  if (identity && online && page === "profile") return showProfile(profileTab, request);
  if (identity && online && page === "friends") return showFriends(request);
  if (identity && page === "play") {
    content.innerHTML = `<h1>Play</h1><div class="dashboard-list">
      ${online ? `<button class="dashboard-tile" id="start-quick"><strong>Quick Play</strong><small>Find a casual or rated opponent.</small></button>` : ""}
      <button class="dashboard-tile" id="start-friend"><strong>Play a friend</strong><small>Share an invite in Telegram.</small></button>
      <button class="dashboard-tile" id="start-pass"><strong>Pass and play</strong><small>Share this device.</small></button></div>`;
    if (online) $("start-quick").onclick = () => chooseTimeControl(true);
    $("start-friend").onclick = () => chooseTimeControl();
    $("start-pass").onclick = startPassAndPlay;
    return;
  }
  if (identity && page === "practice") {
    content.innerHTML = `<h1>Practice</h1><div class="dashboard-list">
      <button class="dashboard-tile" id="start-puzzle"><strong>Daily puzzle</strong><small>Find checkmate in one move.</small></button>
      <button class="dashboard-tile" id="start-computer"><strong>Play the computer</strong><small>Practice at your own pace.</small></button></div>`;
    $("start-puzzle").onclick = () => startPractice("puzzle", todayPuzzleIndex());
    $("start-computer").onclick = () => startPractice("computer");
    return;
  }
  content.innerHTML = `<section class="home-hero"><div class="home-art" aria-hidden="true"><span>♞</span></div>
    <div class="home-intro"><h1>Ready to play?</h1><p>Live chess, right inside Telegram.</p>
    ${identity ? `<button class="home-action" id="home-play">Play chess</button>`
      : `<a class="home-action" href="https://t.me/shahchess_bot/play">Open in Telegram</a>`}</div></section>`
    + (identity ? `<section class="home-training"><h2>Daily puzzle</h2><p>Find mate in one.</p>
       <button class="home-secondary" id="home-puzzle">Solve puzzle</button></section>` : "");
  if (identity) {
    $("home-play").onclick = () => showDashboard("play");
    $("home-puzzle").onclick = () => startPractice("puzzle", todayPuzzleIndex());
  }
}

$("dashboard-home").onclick = () => showDashboard("home");
$("dashboard-account").onclick = () => showDashboard("profile");
$("dashboard-nav").onclick = event => {
  const page = event.target.closest("[data-page]")?.dataset.page;
  if (page) showDashboard(page);
};

async function showFriends(request, notice = "") {
  const content = $("dashboard-content");
  const api = window.ChessMiniSupabase;
  content.innerHTML = `<h1>Friends</h1><p role="status">Loading friends…</p>`;
  const { data, status } = await api.friends("list");
  if (request !== dashboardRequest) return;
  if (!data) {
    content.innerHTML = `<h1>Friends</h1><p>${status === 401 ? "Reopen Chess Mini in Telegram to refresh your session." : "Could not load friends."}</p>
      <button class="home-secondary" id="friends-retry">Retry</button>`;
    $("friends-retry").onclick = () => showDashboard("friends");
    return;
  }
  const person = contact => `<strong>${escapeHtml(contact.name)}</strong>${contact.username ? `<small>@${escapeHtml(contact.username)}</small>` : ""}`;
  const contactRows = data.contacts.map((contact, index) => {
    const canPlay = contact.status === "accepted";
    const canAccept = contact.status === "incoming";
    const buttons = (canPlay ? `<button data-friend="challenge" data-item="${index}">Challenge</button>`
      : canAccept ? `<button data-friend="accept" data-item="${index}">Accept</button>` : `<small>Request sent</small>`)
      + `<button class="friend-quiet" data-friend="remove" data-item="${index}">${canPlay ? "Remove" : canAccept ? "Decline" : "Cancel"}</button>`;
    return `<li class="friend-row"><div>${person(contact)}</div><div class="friend-actions">${buttons}</div></li>`;
  });
  const challengeRows = data.challenges.map((challenge, index) => `<li class="friend-row"><div>
      <strong>${escapeHtml(challenge.name || "Chess player")}</strong><small>${challenge.incoming ? "Invited you" : "Waiting for reply"} · ${Number(challenge.minutes)} min</small></div>
      <div class="friend-actions"><button data-challenge="open" data-item="${index}">${challenge.incoming ? "Play" : "Open"}</button>
      <button class="friend-quiet" data-challenge="dismiss" data-item="${index}">${challenge.incoming ? "Decline" : "Cancel"}</button></div></li>`);
  content.innerHTML = `<div class="friends-heading"><h1>Friends</h1><button id="friends-refresh" class="home-secondary">Refresh</button></div>
    <form class="friend-form" id="friend-form"><label for="friend-username">Add by Telegram username</label>
      <div><input id="friend-username" placeholder="@username" maxlength="33" required autocapitalize="none" spellcheck="false"><button class="home-action">Send request</button></div>
      <small>Ask your friend to open Friends in Chess Mini first.</small></form>
    <p id="friend-feedback" role="status"${notice ? "" : " hidden"}>${escapeHtml(notice)}</p>
    ${challengeRows.length ? `<section class="friends-section"><h2>Challenges</h2><ul>${challengeRows.join("")}</ul></section>` : ""}
    <section class="friends-section"><h2>Friends and requests</h2>${contactRows.length ? `<ul>${contactRows.join("")}</ul>` : `<p>Add a friend by username or from a finished game.</p>`}</section>`;

  const refresh = message => showFriends(++dashboardRequest, message);
  const update = async (action, fields, button, success) => {
    button.disabled = true;
    const result = await api.friends(action, fields);
    if (request !== dashboardRequest) return;
    button.disabled = false;
    if (result.data) {
      const message = typeof success === "function" ? success(result.data) : success;
      refresh(message);
      return;
    }
    const feedback = $("friend-feedback");
    feedback.textContent = typeof result.error === "string" ? result.error : "Could not complete that action. Try refreshing Friends.";
    feedback.hidden = false;
  };
  $("friends-refresh").onclick = () => refresh();
  $("friend-form").onsubmit = event => {
    event.preventDefault();
    const button = event.submitter || $("friend-form").querySelector("button");
    update("request", { username: $("friend-username").value }, button, result =>
      result.status === "accepted" ? "You are already friends." : result.status === "incoming" ? "You already have a request from this player." : "Friend request sent.");
  };
  content.querySelectorAll("[data-friend]").forEach(button => {
    button.onclick = () => {
      const contact = data.contacts[Number(button.dataset.item)];
      if (button.dataset.friend === "challenge") chooseTimeControl(false, false, contact);
      else update(button.dataset.friend, { friendId: contact.id }, button,
        button.dataset.friend === "accept" ? "Friend request accepted." : "Removed from your list.");
    };
  });
  content.querySelectorAll("[data-challenge]").forEach(button => {
    button.onclick = () => {
      const challenge = data.challenges[Number(button.dataset.item)];
      if (button.dataset.challenge === "open") loadInvitedGame(challenge.id);
      else update("dismiss-challenge", { id: challenge.id }, button, "Challenge closed.");
    };
  });
}

function startPassAndPlay() {
  showGameScreen();
  mode = "pass";
  onlineColor = null;
  onlineGame = null;
  over = false;
  $("ov").hidden = true;
  $("card").onclick = null;
  restorePlayerGame();
}

function startPractice(kind, index) {
  showGameScreen();
  mode = kind;
  over = false;
  sel = null; targets = []; last = null;
  game.reset();
  if (kind === "puzzle") {
    puzzleIndex = index;
    game.load(MATE_PUZZLES[index]);
  }
  flipped = game.turn() === "b";
  const color = flipped ? "Black" : "White";
  $("practice-note").textContent = kind === "puzzle" ? `${color} to move. Find mate in one.` : "You play White.";
  $("practice-note").hidden = false;
  $("new").textContent = "Back to menu";
  document.querySelector(".app").classList.add("practice-mode");
  $("ov").hidden = true;
  $("card").onclick = null;
  render();
}

function solvedPuzzle() {
  over = true;
  $("card").innerHTML = `<h2>Puzzle solved</h2><p>Checkmate in one move.</p>
    <button class="btn g" id="next-puzzle">Try another puzzle</button>
    <div class="mode-gap"></div><button class="btn" id="puzzle-home">Back to menu</button>`;
  $("next-puzzle").onclick = () => startPractice("puzzle", (puzzleIndex + 1) % MATE_PUZZLES.length);
  $("puzzle-home").onclick = showStartScreen;
  $("ov").hidden = false;
}

function stopComputer() {
  clearTimeout(computerTimer);
  computer?.terminate();
  computer = null;
}

function requestComputerMove() {
  $("practice-note").textContent = "Computer is thinking…";
  const fen = game.fen();
  findComputerMove(fen, move => {
    if (mode !== "computer" || game.fen() !== fen) return;
    const legal = move ? [] : game.moves({ verbose: true });
    const choice = move || legal.find(candidate => candidate.captured) || legal[0];
    if (choice) play(choice.from, choice.to, choice.promotion);
  });
}

function findComputerMove(fen, onMove) {
  stopComputer();
  let worker = null;
  const reply = move => {
    if (worker !== computer) return;
    stopComputer();
    onMove(move);
  };
  try {
    worker = new Worker("computer.js");
    computer = worker;
    worker.onmessage = ({ data }) => reply(data);
    worker.onerror = () => reply(null);
    computerTimer = setTimeout(() => reply(null), 5000);
    worker.postMessage({ fen });
  } catch {
    reply(null);
  }
}

function inviteLink(id) {
  return `https://t.me/shahchess_bot/play?startapp=${encodeURIComponent(id)}`;
}

function chooseTimeControl(quick = false, rated = false, friend = null) {
  $("ov").hidden = false;
  $("card").innerHTML = `<h2>${friend ? `Challenge ${escapeHtml(friend.name)}` : quick ? "Quick Play" : "Time control"}</h2><p>Choose how much time each player gets.</p>
    <div class="time-options">
      <button class="btn" data-minutes="3">3 min</button>
      <button class="btn" data-minutes="5">5 min</button>
      <button class="btn g" data-minutes="10">10 min</button>
    </div>` + (quick ? `<label class="rated-option"><input type="checkbox" id="rated-game" ${rated ? "checked" : ""}>Rated game</label>` : "")
    + `<div class="mode-gap"></div><button class="btn" id="back-home">Back</button>`;
  $("card").onclick = e => {
    if (e.target.id === "back-home") return showDashboard(friend ? "friends" : "play");
    const minutes = Number(e.target.closest("button")?.dataset.minutes);
    if (minutes) startOnlineGame(minutes, quick, Boolean($("rated-game")?.checked), friend);
  };
}

async function startOnlineGame(minutes, quick, rated, friend) {
  const persist = window.ChessMiniSupabase;
  if (!persist) return;
  $("card").innerHTML = `<h2>Creating game</h2><p>Please wait</p>`;
  const challenge = friend ? await persist.friends("challenge", { friendId: friend.id, minutes }) : null;
  const row = friend ? challenge.data : quick ? await persist.enterQuickPlay(minutes, rated) : await persist.createGame(minutes);
  if (!row) {
    const message = typeof challenge?.error === "string" ? challenge.error : "Check your connection.";
    $("card").innerHTML = `<h2>Could not create game</h2><p>${escapeHtml(message)}</p><button class="btn g" id="retry">Try again</button>
      <div class="mode-gap"></div><button class="btn" id="back-time-control">Back</button>`;
    $("card").onclick = e => {
      if (e.target.id === "retry") startOnlineGame(minutes, quick, rated, friend);
      if (e.target.id === "back-time-control") chooseTimeControl(quick, rated, friend);
    };
    return;
  }
  enterOnlineGame(row, row.white_id === String(persist.getIdentity().telegram_id) ? "w" : "b");
}

function showWaitingCard(row) {
  const minutes = Number(row.clock_w ?? START) / 60000;
  if (row.invited_player_id) {
    $("card").innerHTML = `<h2>Challenge sent</h2><p>Your friend can accept from Friends. ${minutes} min per player.</p>
      <button class="btn g" id="challenge-back">Back to Friends</button>
      <div class="mode-gap"></div><button class="btn" id="challenge-cancel">Cancel challenge</button>`;
    $("card").onclick = async event => {
      if (event.target.id === "challenge-back") return openFriendsFromGame();
      if (event.target.id !== "challenge-cancel") return;
      const session = onlineSession;
      event.target.disabled = true;
      const result = await window.ChessMiniSupabase.friends("dismiss-challenge", { id: row.id });
      if (session !== onlineSession) return;
      if (result.data) return openFriendsFromGame();
      event.target.disabled = false;
      syncOnlineGame(session);
    };
    $("ov").hidden = false;
    return;
  }
  if (row.quick_play) {
    $("card").innerHTML = `<h2>Finding an opponent…</h2><p>${minutes} min per player · ${row.rated ? "Rated" : "Casual"}</p>
      <button class="btn" id="cancel-search">Cancel search</button>`;
    $("card").onclick = async e => {
      if (e.target.id !== "cancel-search") return;
      const session = onlineSession;
      e.target.disabled = true;
      const latest = await window.ChessMiniSupabase.leaveQuickPlay(session.id);
      if (session !== onlineSession) return;
      if (latest?.status === "finished") return showStartScreen();
      if (latest?.status === "active") return applyOnlineRow(latest);
      e.target.disabled = false;
      syncOnlineGame(session);
    };
    $("ov").hidden = false;
    return;
  }
  const link = inviteLink(row.id);
  $("card").innerHTML = `<h2>Waiting for a friend</h2><p>${minutes} min per player</p>
    <button class="btn g" id="share-link">Share invite</button>
    <div class="mode-gap"></div><button class="btn" id="copy-link">Copy link</button>
    <div class="mode-gap"></div><button class="btn" id="back-home">Back</button>`;
  $("card").onclick = async e => {
    if (e.target.id === "back-home") showStartScreen();
    if (e.target.id === "share-link") {
      tg.openTelegramLink?.(`https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent("Play chess with me")}`);
    }
    if (e.target.id === "copy-link") {
      try {
        await navigator.clipboard.writeText(link);
        e.target.textContent = "Copied";
      } catch {
        if (!e.target.isConnected) return;
        const field = document.createElement("input");
        field.value = link;
        field.readOnly = true;
        field.setAttribute("aria-label", "Invite link");
        e.target.replaceWith(field);
        field.focus();
        field.select();
      }
    }
  };
  $("ov").hidden = false;
}

function openFriendsFromGame() {
  showStartScreen();
  showDashboard("friends");
}

function setOnlineNotice(message = "", retry = false) {
  $("connection-note").hidden = !message;
  $("connection-message").textContent = message;
  $("retry-sync").hidden = !retry;
}

async function syncOnlineGame(session, failedSave = null) {
  if (!session || session !== onlineSession) return;
  if (session.saving || session.rematching) {
    session.refreshAfterSave = true;
    return;
  }
  const request = ++session.syncRequest;
  session.syncing = request;
  const { data: row, error } = await window.ChessMiniSupabase.loadGame(session.id);
  if (session.syncing === request) session.syncing = null;
  if (session !== onlineSession || request !== session.syncRequest) return;
  if (error || !row) {
    session.needsSync = true;
    setOnlineNotice("Could not refresh the game.", true);
    return;
  }

  session.needsSync = false;
  applyOnlineRow(row);
  let message = "";
  if (failedSave?.pgn !== undefined && row.pgn !== failedSave.pgn) message = "Move could not be confirmed.";
  if (failedSave && failedSave.pgn === undefined && !over) message = "Result could not be confirmed.";
  setOnlineNotice(message, Boolean(message && session.timeoutAttempted && !over));
}

$("retry-sync").onclick = () => {
  const session = onlineSession;
  if (!session) return;
  session.timeoutAttempted = false;
  setOnlineNotice("Refreshing game…");
  syncOnlineGame(session);
};
addEventListener("online", () => syncOnlineGame(onlineSession));
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") syncOnlineGame(onlineSession);
});
setInterval(() => {
  const session = onlineSession;
  if (session && !session.live && !session.syncing && !document.hidden
    && (!over || ("rematch_requested_by" in onlineGame && !onlineGame.rematch_game_id))) syncOnlineGame(session);
}, window.ChessMiniSupabase?.usesSecureGameService ? 2000 : 4000);

async function saveOnlineGame(position, ending, command) {
  const session = onlineSession;
  if (!session || session.saving || session.needsSync || onlineGame.status !== "active") return false;
  session.saving = true;
  session.syncRequest++;
  setOnlineNotice(position.pgn !== undefined ? "Saving move…" : "Saving result…");

  const row = await window.ChessMiniSupabase.updateGame(onlineGame, {
    ...position,
    status: ending ? "finished" : "active",
    result: ending ? ending[2] : null,
    clock_w: Math.round(clocks.w),
    clock_b: Math.round(clocks.b)
  }, command);
  if (session !== onlineSession) return false;
  session.saving = false;
  const shouldRefresh = session.refreshAfterSave || !row;
  session.refreshAfterSave = false;
  if (row) {
    session.needsSync = false;
    const moveSaved = !position.fen || row.fen === position.fen;
    const confirmedEnding = moveSaved && ending?.[2] === row.result ? ending : null;
    applyOnlineRow(row, confirmedEnding);
    setOnlineNotice();
  } else {
    session.needsSync = true;
    setOnlineNotice("Checking the latest game state…");
  }
  if (shouldRefresh) syncOnlineGame(session, row ? null : position);
  return Boolean(row && (!position.fen || row.fen === position.fen));
}

function applyOnlineRow(row, ending = null) {
  const changed = !onlineGame || row.pgn !== onlineGame.pgn || row.fen !== onlineGame.fen
    || row.status !== onlineGame.status;
  const rematchChanged = row.rematch_requested_by !== onlineGame?.rematch_requested_by
    || row.rematch_game_id !== onlineGame?.rematch_game_id;
  onlineGame = row;
  if (row.quick_play && row.status === "finished" && row.result == null) return showStartScreen();
  if (row.invited_player_id && row.status === "finished" && row.result == null) return openFriendsFromGame();
  onlineNames = { w: row.white_name || "White", b: row.black_name || "Black" };
  clocks = { w: Number(row.clock_w ?? START), b: Number(row.clock_b ?? START) };
  if (changed) {
    onlineSession.timeoutAttempted = false;
    sel = null; targets = [];
    if ((!row.pgn || !game.load_pgn(row.pgn)) && row.fen) game.load(row.fen);
    const history = game.history({ verbose: true });
    last = history.length ? history[history.length - 1] : null;
  }
  lastTick = Date.now();
  if (row.last_move_ms != null && row.status === "active") {
    const turn = game.turn();
    const gameTime = window.ChessMiniSupabase.getGameTime();
    clocks[turn] = Math.max(0, clocks[turn] - Math.max(0, gameTime - Number(row.last_move_ms)));
    if (clocks[turn] > 0) onlineSession.timeoutAttempted = false;
  }
  over = row.status === "finished";
  render();
  if (over && (changed || rematchChanged)) {
    onlineSession.ending ||= ending || gameEnding();
    showOnlineResult(row, onlineSession.ending);
  }
  if (!changed) return;
  if (row.status === "waiting") showWaitingCard(row);
  if (row.status === "active") {
    $("ov").hidden = true;
    $("card").onclick = null;
  }
}

function showOnlineResult(row, ending) {
  const winner = row.result === "white" ? "w" : row.result === "black" ? "b" : null;
  const title = ending?.[0] || (winner ? (winner === "w" ? "White wins" : "Black wins") : "Draw");
  const sub = ending?.[1] || (winner ? onlineNames[winner] + " wins" : "Game drawn");
  const identity = String(window.ChessMiniSupabase.getIdentity().telegram_id);
  const ratingDelta = row.white_id === identity ? row.white_rating_delta : row.black_rating_delta;
  const canRematch = "rematch_requested_by" in row && row.white_id && row.black_id;
  const canAddFriend = row.white_id && row.black_id && row.white_id !== row.black_id
    && ["white", "black", "draw"].includes(row.result) && window.ChessMiniSupabase.usesSecureGameService;
  const waiting = !row.rematch_game_id && row.rematch_requested_by === identity;
  const label = row.rematch_game_id ? "Play rematch" : waiting ? "Rematch offered"
    : row.rematch_requested_by ? "Accept rematch" : "Offer rematch";
  $("card").innerHTML = `<h2>${escapeHtml(title)}</h2><p>${escapeHtml(sub)}</p>`
    + (Number.isInteger(ratingDelta) ? `<p>Rating ${ratingDelta >= 0 ? "+" : ""}${ratingDelta}</p>` : "")
    + (canRematch ? `<button class="btn g" id="rematch" ${waiting ? "disabled" : ""}>${label}</button><div class="mode-gap"></div>` : "")
    + (canAddFriend ? `<button class="btn" id="add-opponent" data-add-opponent></button><div class="mode-gap"></div>` : "")
    + (["white", "black", "draw"].includes(row.result) ? `<button class="btn" id="share-result">Share result</button><div class="mode-gap"></div>` : "")
    + `<button class="btn${canRematch ? "" : " g"}" id="own-game">New game</button>`;
  if (canAddFriend) updateOpponentButton($("add-opponent"));
  $("card").onclick = e => {
    if (e.target.id === "own-game") showStartScreen();
    if (e.target.id === "rematch") requestOrOpenRematch(row, e.target);
    if (e.target.id === "share-result") shareOnlineResult(row, e.target);
    if (e.target.id === "add-opponent") requestOpponent();
  };
  $("ov").hidden = false;
}

function updateOpponentButton(button) {
  const status = onlineSession?.opponentRequest;
  const labels = { pending: "Sending…", incoming: "Request received", outgoing: "Request sent", accepted: "Friends" };
  button.textContent = status === "incoming" && over ? "View friend request" : labels[status] || "Add friend";
  button.disabled = Boolean(status && !(status === "incoming" && over));
}

async function requestOpponent() {
  const session = onlineSession;
  if (session.opponentRequest === "incoming" && over) return openFriendsFromGame();
  if (session.opponentRequest) return;
  session.opponentRequest = "pending";
  document.querySelectorAll("[data-add-opponent]").forEach(updateOpponentButton);
  const { data, error } = await window.ChessMiniSupabase.friends("request", { id: session.id });
  if (session !== onlineSession) return;
  session.opponentRequest = data?.status;
  document.querySelectorAll("[data-add-opponent]").forEach(updateOpponentButton);
  if (error) setOnlineNotice(typeof error === "string" ? error : "Could not send friend request.");
}

async function shareOnlineResult(row, button) {
  const persist = window.ChessMiniSupabase;
  if (persist.usesSecureGameService && tg?.shareMessage && tg.isVersionAtLeast?.("8.0")) {
    button.disabled = true;
    const preparedId = await persist.prepareResultShare(row.id);
    if (!button.isConnected) return;
    button.disabled = false;
    if (preparedId) {
      try {
        tg.shareMessage(preparedId);
        return;
      } catch {
        // Older clients can still share the result as text.
      }
    }
  }
  const white = row.white_name || "White";
  const black = row.black_name || "Black";
  const outcome = row.result === "draw" ? "Draw" : `${row.result === "white" ? white : black} wins`;
  const text = `Chess Mini\n${white} vs ${black}\n${outcome}`;
  tg?.openTelegramLink?.(`https://t.me/share/url?url=${encodeURIComponent("https://t.me/shahchess_bot/play")}&text=${encodeURIComponent(text)}`);
}

async function requestOrOpenRematch(original, button) {
  const session = onlineSession;
  if (session.rematching) return;
  const persist = window.ChessMiniSupabase;
  session.rematching = true;
  session.syncRequest++;
  button.disabled = true;
  setOnlineNotice("Opening rematch…");

  const row = original.rematch_game_id ? original : await persist.requestRematch(original.id);
  if (session !== onlineSession) return;
  if (row?.rematch_game_id) {
    const { data: rematch } = await persist.loadGame(row.rematch_game_id);
    if (session !== onlineSession) return;
    const playerId = String(persist.getIdentity().telegram_id);
    if (rematch?.white_id === playerId || rematch?.black_id === playerId) {
      setOnlineNotice();
      enterOnlineGame(rematch, rematch.white_id === playerId ? "w" : "b");
      return;
    }
  }

  session.rematching = false;
  button.disabled = false;
  if (row) applyOnlineRow(row);
  if (session.refreshAfterSave || !row) {
    session.refreshAfterSave = false;
    await syncOnlineGame(session);
  }
  if (session === onlineSession) {
    if (!row || row.rematch_game_id) setOnlineNotice("Could not open the rematch. Try again.");
    else if (!session.needsSync) setOnlineNotice();
  }
}

function enterOnlineGame(row, color) {
  showGameScreen();
  const session = { id: row.id, syncRequest: 0, syncing: null, live: false, saving: false, needsSync: false,
    refreshAfterSave: false, timeoutAttempted: false, rematching: false, ending: null };
  mode = "online";
  onlineColor = color;
  onlineGame = null;
  onlineSession = session;
  flipped = color === "b";
  game.reset();
  applyOnlineRow(row);
  window.ChessMiniSupabase.subscribeGame(row.id, () => syncOnlineGame(session), status => {
    if (session !== onlineSession) return;
    if (status === "SUBSCRIBED") {
      session.live = true;
      syncOnlineGame(session);
    } else if (["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"].includes(status)) {
      session.live = false;
      session.needsSync = true;
      session.syncRequest++;
      setOnlineNotice("Live connection lost.", true);
    }
  });
}

function showInviteError(title, message, retry) {
  $("card").innerHTML = `<h2>${title}</h2><p>${message}</p>`
    + (retry ? `<button class="btn g" id="retry-invite">Try again</button><div class="mode-gap"></div>` : "")
    + `<button class="btn" id="start-own">Back to Chess Mini</button>`;
  $("card").onclick = e => {
    if (e.target.id === "retry-invite") retry();
    if (e.target.id === "start-own") showStartScreen();
  };
  $("ov").hidden = false;
}

function gameOutcome(row, id) {
  if (row.result === "draw") return "Draw";
  return row.result === (row.white_id === id ? "white" : "black") ? "Win" : "Loss";
}

function ratingProgress(history, id, rating) {
  if (!Number.isFinite(rating)) return "";
  const values = [rating];
  for (const row of history) {
    const change = row.white_id === id ? row.white_rating_delta : row.black_rating_delta;
    if (Number.isInteger(change)) values.push(values.at(-1) - change);
  }
  if (values.length === 1) return "";
  values.reverse();
  const min = Math.min(...values), max = Math.max(...values);
  const count = values.length - 1;
  const bars = values.map(value => `<span style="--height:${24 + Math.round((value - min) * 76 / Math.max(1, max - min))}%" title="${value}"></span>`).join("");
  return `<section class="profile-section"><h3>Recent rating trend</h3><div class="rating-chart" role="img" aria-label="Rating moved from ${values[0]} to ${rating} over ${count} rated ${count === 1 ? "game" : "games"}">${bars}</div>
    <div class="rating-scale"><span>${values[0]}</span><span>${rating}</span></div></section>`;
}

function profileHeading(identity) {
  const name = escapeHtml(identity.first_name || "Chess player");
  const handle = identity.username ? `<p>@${escapeHtml(identity.username)}</p>` : "";
  return `<div class="profile-header"><div class="profile-avatar">${avatarHTML(identity)}</div><div><h1>${name}</h1>${handle}</div></div>`;
}

function renderProfile(profile, id, identity, tab) {
  const rating = profile.rating;
  const history = profile.history || [];
  const record = profile.record || (Array.isArray(profile.history) ? {
    wins: history.filter(row => gameOutcome(row, id) === "Win").length,
    draws: history.filter(row => row.result === "draw").length,
    losses: history.filter(row => gameOutcome(row, id) === "Loss").length
  } : null);
  const games = record ? record.wins + record.draws + record.losses : 0;
  const ratedGames = Number(profile.ratedGames ?? 0);
  const form = history.slice(0, 8).map(row => {
    const result = gameOutcome(row, id);
    return `<span class="outcome ${result.toLowerCase()}" aria-label="${result}">${result[0]}</span>`;
  }).join("");
  const content = $("dashboard-content");
  content.innerHTML = `${profileHeading(identity)}<div class="profile-tabs" role="group" aria-label="Profile view">
      <button data-profile-tab="overview" aria-pressed="${tab === "overview"}">Overview</button>
      <button data-profile-tab="games" aria-pressed="${tab === "games"}">Games</button></div>
    ${tab === "overview" ? `<div class="profile-rating"><div><span>Elo rating</span><strong>${Number.isFinite(rating) ? rating : "—"}</strong></div>
      ${Number.isFinite(rating) ? `<span>${ratedGames} rated ${ratedGames === 1 ? "game" : "games"}</span>` : ""}</div>
      ${record ? `<section class="profile-section"><h3>${profile.record ? "Online record" : "Recent record"}</h3>
        <dl class="profile-record"><div><dt>Wins</dt><dd>${record.wins}</dd></div><div><dt>Draws</dt><dd>${record.draws}</dd></div><div><dt>Losses</dt><dd>${record.losses}</dd></div></dl>
        ${games ? `<p>${Math.round(record.wins / games * 100)}% wins across ${games} ${games === 1 ? "game" : "games"}</p>` : `<p>Finish an online game to start your record.</p>`}</section>` : ""}
      ${form ? `<section class="profile-section"><h3>Recent form</h3><div class="game-form">${form}</div></section>` : ""}
      ${ratingProgress(history, id, rating)}` : `<section class="profile-section"><h3>Game history</h3>
      ${Array.isArray(profile.history) ? `
      <label class="history-filter" for="game-filter">Show <select id="game-filter"><option value="all">All games</option><option value="rated">Rated</option><option value="casual">Casual Quick Play</option><option value="friends">Friend games</option></select></label>
      <div id="profile-games" class="history-list"></div>` : `<p>Game history is temporarily unavailable.</p>`}</section>`}
    ${profile.history === null || profile.rating === null || profile.record === null ? `<div class="dashboard-message"><p>Some profile data is temporarily unavailable.</p><button class="home-secondary" id="profile-retry">Retry</button></div>` : ""}`;
  if ($("profile-retry")) $("profile-retry").onclick = () => showDashboard("profile", tab);
  const avatar = content.querySelector(".profile-avatar img");
  if (avatar) avatar.onerror = () => avatar.remove();
  content.querySelectorAll("[data-profile-tab]").forEach(button => {
    button.onclick = () => {
      renderProfile(profile, id, identity, button.dataset.profileTab);
      content.querySelector(`[data-profile-tab="${button.dataset.profileTab}"]`).focus();
    };
  });
  if (tab !== "games" || !$("game-filter")) return;
  $("game-filter").value = historyFilter;
  const dateFormat = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" });
  const renderGames = () => {
    const filter = historyFilter = $("game-filter").value;
    const rows = history.filter(row => filter === "all" || (filter === "rated" && row.rated)
      || (filter === "casual" && row.quick_play && !row.rated) || (filter === "friends" && row.quick_play === false && !row.rated));
    $("profile-games").innerHTML = rows.map((row, index) => {
      const opponent = row.white_id === id ? row.black_name : row.white_name;
      const outcome = gameOutcome(row, id);
      const date = row.finished_at ? new Date(row.finished_at) : new Date(Number(row.last_move_ms || 0));
      const details = [row.rated ? "Rated" : row.quick_play ? "Casual" : row.quick_play === false ? "Friend game" : "Online",
        row.minutes ? `${Number(row.minutes)} min` : "", date.getTime() > 0 ? dateFormat.format(date) : ""].filter(Boolean).join(" · ");
      return `<button class="history-game" data-game="${index}"><span><strong>${escapeHtml(opponent || "Opponent")}</strong><small>${escapeHtml(details)}</small></span><span class="outcome ${outcome.toLowerCase()}">${outcome}</span></button>`;
    }).join("") || `<p>${history.length ? "No recent games match this filter." : "Finished online games will appear here."}</p>`;
    $("profile-games").querySelectorAll("[data-game]").forEach(button => {
      button.onclick = () => openReplay(rows[Number(button.dataset.game)]);
    });
  };
  $("game-filter").onchange = renderGames;
  renderGames();
}

async function showProfile(tab, request) {
  const persist = window.ChessMiniSupabase;
  const identity = persist.getIdentity();
  const content = $("dashboard-content");
  content.innerHTML = `${profileHeading(identity)}<p role="status">Loading profile…</p>`;
  const { data: profile, status } = await persist.loadProfile();
  if (request !== dashboardRequest) return;
  if (!profile) {
    content.innerHTML = `${profileHeading(identity)}<div class="dashboard-message" role="status">
      <p>${status === 401 ? "Close Chess Mini and reopen it in Telegram to refresh your session." : "Your profile could not load. Check your connection and try again."}</p>
      <button class="home-secondary" id="profile-retry">${status === 401 ? "Close Mini App" : "Try again"}</button></div>`;
    $("profile-retry").onclick = () => {
      if (status === 401 && tg?.close) tg.close();
      else showDashboard("profile", tab);
    };
    return;
  }
  renderProfile(profile, String(identity.telegram_id), profile.identity || identity, tab);
}

async function openReplay(entry) {
  const request = ++dashboardRequest;
  const content = $("dashboard-content");
  content.innerHTML = `<h1>Game replay</h1><p role="status">Loading replay…</p>`;
  const { data: row } = await window.ChessMiniSupabase.loadGame(entry.id);
  if (request !== dashboardRequest) return;
  const recording = new Chess();
  const loaded = row?.pgn && recording.load_pgn(row.pgn);
  if (!loaded && (!row?.fen || !recording.load(row.fen))) {
    content.innerHTML = `<h1>Replay unavailable</h1><button class="home-secondary" id="history-return">Game history</button>`;
    $("history-return").onclick = () => showDashboard("profile", "games");
    return;
  }
  const cleanName = name => String(name || "").replace(/["\\\r\n]/g, " ");
  const result = row.result === "white" ? "1-0" : row.result === "black" ? "0-1" : row.result === "draw" ? "1/2-1/2" : "*";
  recording.header("Event", "Chess Mini", "White", cleanName(row.white_name) || "White", "Black", cleanName(row.black_name) || "Black", "Result", result);
  replay = { moves: recording.history({ verbose: true }), fen: recording.header().FEN, pgn: recording.pgn(), ply: 0 };
  showGameScreen();
  mode = "replay";
  flipped = row.black_id === String(window.ChessMiniSupabase.getIdentity().telegram_id);
  onlineNames = { w: row.white_name || "White", b: row.black_name || "Black" };
  clocks = { w: Number(row.clock_w ?? START), b: Number(row.clock_b ?? START) };
  $("ov").hidden = true;
  $("game-controls").hidden = true;
  $("replay-controls").hidden = false;
  $("replay-analysis").hidden = false;
  $("replay-pgn").textContent = "Copy PGN";
  setReplayPly(0);
}

function setReplayPly(ply) {
  stopComputer();
  sel = null; targets = [];
  replay.ply = ply;
  if (replay.fen) game.load(replay.fen);
  else game.reset();
  for (const move of replay.moves.slice(0, ply)) game.move(move);
  last = replay.moves[ply - 1] || null;
  $("replay-prev").disabled = ply === 0;
  $("replay-next").disabled = ply === replay.moves.length;
  $("replay-suggest").disabled = game.game_over();
  $("replay-status").textContent = replay.moves.length ? `Half-move ${ply} of ${replay.moves.length}` : "No moves recorded in this game.";
  render();
}

$("replay-prev").onclick = () => setReplayPly(replay.ply - 1);
$("replay-next").onclick = () => setReplayPly(replay.ply + 1);
$("history-back").onclick = () => { showStartScreen(); showDashboard("profile", "games"); };
$("replay-suggest").onclick = () => {
  if (!replay || game.game_over()) return;
  $("replay-suggest").disabled = true;
  $("replay-status").textContent = "Checking the position…";
  findComputerMove(game.fen(), move => {
    $("replay-suggest").disabled = false;
    if (!move) {
      $("replay-status").textContent = "Move suggestion unavailable.";
      return;
    }
    sel = move.from;
    targets = [move];
    $("replay-status").textContent = `Suggested move ${move.san}`;
    render();
  });
};
$("replay-pgn").onclick = async () => {
  const selected = replay;
  if (!selected) return;
  try {
    await navigator.clipboard.writeText(selected.pgn);
    if (replay === selected) $("replay-pgn").textContent = "Copied";
  } catch {
    if (replay !== selected) return;
    const field = $("replay-copy");
    field.value = selected.pgn;
    field.hidden = false;
    field.focus();
    field.select();
  }
};

async function loadInvitedGame(id) {
  const persist = window.ChessMiniSupabase;
  const retry = () => loadInvitedGame(id);
  const showRetry = () => showInviteError("Could not join game", "Check your connection and try again.", retry);
  $("card").onclick = null;
  $("card").innerHTML = `<h2>Opening game…</h2>`;
  $("ov").hidden = false;
  const { data, error } = await persist.loadGame(id);
  if (error) return showRetry();
  if (!data) return showInviteError("Game not found", "Check the invite link.");
  let row = data;
  const telegramId = String(persist.getIdentity().telegram_id);
  if (row.white_id === telegramId) return enterOnlineGame(row, "w");
  if (row.black_id === telegramId) return enterOnlineGame(row, "b");
  if (row.status === "waiting" && !row.black_id) {
    const joined = await persist.joinGame(row);
    if (joined) return enterOnlineGame(joined, "b");
    const latest = await persist.loadGame(id);
    if (latest.error) return showRetry();
    if (!latest.data) return showInviteError("This invite is no longer available", "Ask your friend to send a new invite.");
    row = latest.data;
    if (row.black_id === telegramId) return enterOnlineGame(row, "b");
    if (row.status === "waiting" && !row.black_id) return showRetry();
  }
  showInviteError("This invite is no longer available", "Ask your friend to send a new invite.");
}

function initializeApp() {
  const identity = window.ChessMiniSupabase?.getIdentity();
  const startParam = tg?.initDataUnsafe?.start_param;
  if (identity && startParam) loadInvitedGame(String(startParam));
  else showStartScreen();
}

initializeApp();
