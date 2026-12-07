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
let onlineGameId = null;
let onlineNames = { w: "White", b: "Black" };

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
    const active = !over && game.history().length > 0 && game.turn() === c;
    const identity = id === "bot" ? (window.ChessMiniSupabase && window.ChessMiniSupabase.getIdentity()) : null;
    const bottomName = mode === "online"
      ? onlineNames[c]
      : (identity && identity.first_name ? identity.first_name : (c === "w" ? "White" : "Black"));
    const avatar = identity && identity.photo_url
      ? `<img class="avatar" src="${escapeHtml(identity.photo_url)}" alt="">`
      : img(c, "k", "");
    const name = mode === "online"
      ? bottomName
      : (id === "bot" && identity ? bottomName : (c === "w" ? "White" : "Black"));
    $(id).innerHTML = `<div class="who"><div class="av">${img(c, "k", "")}</div><div>
      <div class="nm">${name}</div>
      <div class="cap">${icons}${diff > 0 ? `<span>+${diff}</span>` : ""}</div></div></div>
      <div class="clk${active ? " on" : ""}${s <= 20 && active ? " low" : ""}" data-c="${c}">${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}</div>`;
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
  const p = game.get(name);
  if (mode === "online") {
    if (over || game.turn() !== onlineColor) {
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

function play(from, to, promo) {
  const m = game.move({ from, to, promotion: promo || "q" });
  if (!m) return;
  if (game.history().length === 1) lastTick = Date.now();
  last = { from, to }; sel = null; targets = [];
  beep(m.captured ? 330 : 520);
  if (game.in_check()) setTimeout(() => beep(760, 0.12), 90);
  render();
  if (!checkEnd()) {
    const persist = window.ChessMiniSupabase;
    if (mode === "online" && persist && onlineGameId) {
      const now = Date.now();
      persist.updateGame(onlineGameId, {
        fen: game.fen(),
        pgn: game.pgn(),
        clock_w: Math.round(clocks.w),
        clock_b: Math.round(clocks.b),
        last_move_ms: now,
        status: "active"
      });
    } else if (persist) {
      persist.queueSave(game.pgn(), clocks.w, clocks.b);
    }
  }
  if (tg && tg.HapticFeedback) tg.HapticFeedback.impactOccurred("light");
}

function checkEnd(persistResult = true) {
  if (game.in_checkmate()) { finish("Checkmate", (game.turn() === "w" ? "Black" : "White") + " wins", persistResult, game.turn() === "w" ? "black" : "white"); return true; }
  if (game.in_stalemate()) { finish("Draw", "Stalemate", persistResult, "draw"); return true; }
  if (game.in_threefold_repetition()) { finish("Draw", "Threefold repetition", persistResult, "draw"); return true; }
  if (game.insufficient_material()) { finish("Draw", "Not enough material", persistResult, "draw"); return true; }
  if (game.in_draw()) { finish("Draw", "50-move rule", persistResult, "draw"); return true; }
  return false;
}

function finish(title, sub, persistResult = true, result = null) {
  if (over) return;
  over = true; beep(240, 0.3); bars();
  $("card").innerHTML = `<h2>${title}</h2><p>${sub}</p><button class="btn g" id="again">New game</button>`;
  $("card").onclick = e => { if (e.target.id === "again") showStartScreen(); };
  $("ov").hidden = false;
  if (mode === "online" && persistResult && result && window.ChessMiniSupabase) {
    window.ChessMiniSupabase.updateGame(onlineGameId, {
      status: "finished",
      result,
      fen: game.fen(),
      pgn: game.pgn(),
      clock_w: Math.round(clocks.w),
      clock_b: Math.round(clocks.b),
      last_move_ms: onlineGame && onlineGame.last_move_ms ? onlineGame.last_move_ms : Date.now()
    });
  } else if (persistResult) {
    const persist = window.ChessMiniSupabase;
    if (persist) persist.clearGame(true);
  }
}

function reset() {
  if (mode === "online") {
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
  if (over || game.history().length === 0) return;
  const c = game.turn();
  if (mode === "online") {
    if (!onlineGame || onlineGame.status !== "active" || onlineGame.last_move_ms == null) return;
  }
  clocks[c] -= dt;
  if (clocks[c] <= 0) {
    clocks[c] = 0;
    const result = c === "w" ? "black" : "white";
    return finish("Time out", (c === "w" ? "Black" : "White") + " wins on time", true, result);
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
  if (!over && game.history().length) {
    const resigned = mode === "online" ? onlineColor : game.turn();
    const winner = resigned === "w" ? "black" : "white";
    finish("Resigned", (resigned === "w" ? "White" : "Black") + " resigned", true, winner);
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
  onlineColor = null;
  onlineGame = null;
  onlineGameId = null;
  over = false;
  game.reset();
  sel = null; targets = []; last = null;
  clocks = { w: START, b: START }; lastTick = Date.now();
  const identity = window.ChessMiniSupabase && window.ChessMiniSupabase.getIdentity();
  $("card").innerHTML = `<h2>Choose a mode</h2><p></p>`
    + (identity ? `<button class="btn g start-online">Play a friend online</button><div class="mode-gap"></div>` : "")
    + `<button class="btn start-pass">Pass and play</button>`;
  $("card").querySelector(".start-pass").onclick = startPassAndPlay;
  const onlineButton = $("card").querySelector(".start-online");
  if (onlineButton) onlineButton.onclick = startOnlineGame;
  $("ov").hidden = false;
  render();
}

function startPassAndPlay() {
  mode = "pass";
  onlineColor = null;
  onlineGame = null;
  over = false;
  $("ov").hidden = true;
  $("card").onclick = null;
  restorePlayerGame();
}

function inviteLink(id) {
  return `https://t.me/shahchess_bot/play?startapp=${encodeURIComponent(id)}`;
}

async function startOnlineGame() {
  const persist = window.ChessMiniSupabase;
  if (!persist) return;
  $("card").innerHTML = `<h2>Creating game</h2><p>Please wait</p>`;
  const row = await persist.createGame();
  if (!row) {
    $("card").innerHTML = `<h2>Could not create game</h2><p>Check your connection</p><button class="btn g" id="retry">Try again</button>`;
    $("card").onclick = e => { if (e.target.id === "retry") startOnlineGame(); };
    return;
  }
  enterOnlineGame(row, "w");
  const link = inviteLink(row.id);
  if (tg && typeof tg.openTelegramLink === "function") {
    tg.openTelegramLink(`https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent("Play chess with me")}`);
  }
  showWaitingCard(row.id);
}

function showWaitingCard(id) {
  const link = inviteLink(id);
  $("card").innerHTML = `<h2>Waiting for friend</h2><p>Share the link to start</p><button class="btn g" id="copy-link">Copy link</button>`;
  $("card").onclick = async e => {
    if (e.target.id !== "copy-link") return;
    try {
      if (navigator.clipboard) await navigator.clipboard.writeText(link);
      else { const input = document.createElement("textarea"); input.value = link; document.body.appendChild(input); input.select(); document.execCommand("copy"); input.remove(); }
      e.target.textContent = "Copied";
    } catch (err) {}
  };
  $("ov").hidden = false;
}

function applyOnlineRow(row) {
  if (!row) {
    if (onlineGameId && window.ChessMiniSupabase) window.ChessMiniSupabase.loadGame(onlineGameId).then(refetched => {
      if (refetched) applyOnlineRow(refetched);
    });
    return;
  }
  onlineGame = row;
  onlineNames = { w: row.white_name || "White", b: row.black_name || "Black" };
  clocks = {
    w: row.clock_w == null ? START : Number(row.clock_w),
    b: row.clock_b == null ? START : Number(row.clock_b)
  };
  if (row.pgn) {
    try { game.load_pgn(row.pgn); } catch (e) { if (row.fen) game.load(row.fen); }
  } else if (row.fen) {
    try { game.load(row.fen); } catch (e) {}
  }
  if (row.last_move_ms != null && row.status === "active") {
    const elapsed = Math.max(0, Date.now() - Number(row.last_move_ms));
    const turn = game.turn();
    clocks[turn] = Math.max(0, clocks[turn] - elapsed);
  }
  lastTick = Date.now();
  const history = game.history({ verbose: true });
  if (history.length) {
    const move = history[history.length - 1];
    last = { from: move.from, to: move.to };
  } else {
    last = null;
  }
  over = row.status === "finished";
  render();
  if (row.status === "waiting" && onlineColor === "w") showWaitingCard(row.id);
  if (row.status === "finished") showOnlineResult(row);
  if (row.status === "active") {
    $("ov").hidden = true;
    $("card").onclick = null;
  }
  if (row.status === "active" && (clocks.w <= 0 || clocks.b <= 0)) {
    const c = clocks.w <= 0 ? "w" : "b";
    const result = c === "w" ? "black" : "white";
    finish("Time out", (c === "w" ? "Black" : "White") + " wins on time", true, result);
  }
}

function showOnlineResult(row) {
  let title = "Draw";
  let sub = "Game drawn";
  if (row.result === "white") { title = "White wins"; sub = onlineNames.w + " wins"; }
  if (row.result === "black") { title = "Black wins"; sub = onlineNames.b + " wins"; }
  $("card").innerHTML = `<h2>${escapeHtml(title)}</h2><p>${escapeHtml(sub)}</p><button class="btn g" id="own-game">Start my own</button>`;
  $("card").onclick = e => { if (e.target.id === "own-game") showStartScreen(); };
  $("ov").hidden = false;
}

function enterOnlineGame(row, color) {
  mode = "online";
  onlineColor = color;
  onlineGameId = row.id;
  flipped = color === "b";
  game.reset();
  applyOnlineRow(row);
  const persist = window.ChessMiniSupabase;
  if (persist) {
    persist.subscribeGame(row.id, applyOnlineRow, status => {
      const note = $("connection-note");
      if (status === "SUBSCRIBED") {
        note.hidden = true;
        persist.loadGame(row.id).then(refetched => { if (refetched) applyOnlineRow(refetched); });
      } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
        note.hidden = false;
      }
    });
  }
}

async function loadInvitedGame(id) {
  const persist = window.ChessMiniSupabase;
  if (!persist) { showStartScreen(); return; }
  const row = await persist.loadGame(id);
  if (!row) {
    $("card").innerHTML = `<h2>Game not found</h2><p>Check the link and try again</p><button class="btn g" id="start-own">Start my own</button>`;
    $("card").onclick = e => { if (e.target.id === "start-own") showStartScreen(); };
    $("ov").hidden = false;
    return;
  }
  const identity = persist.getIdentity();
  const telegramId = identity ? String(identity.telegram_id) : "";
  if (telegramId && row.white_id === telegramId) {
    enterOnlineGame(row, "w");
  } else if (telegramId && row.black_id === telegramId) {
    enterOnlineGame(row, "b");
  } else if (!row.black_id) {
    const joined = await persist.joinGame(id);
    if (joined) enterOnlineGame(joined, "b");
  } else {
    $("card").innerHTML = `<h2>This game is full</h2><p></p><button class="btn g" id="start-own">Start my own</button>`;
    $("card").onclick = e => { if (e.target.id === "start-own") showStartScreen(); };
    $("ov").hidden = false;
  }
}

async function initializeApp() {
  const persist = window.ChessMiniSupabase;
  const identity = persist && persist.getIdentity();
  const startParam = tg && tg.initDataUnsafe ? tg.initDataUnsafe.start_param : null;
  if (identity && startParam) {
    await loadInvitedGame(String(startParam));
  } else if (identity) {
    await persist.upsertAndLoad();
    showStartScreen();
  } else {
    showStartScreen();
  }
}

initializeApp();
