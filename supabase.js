const SUPABASE_URL = "https://ussedaqmldddoccvehmf.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_v3gt8nbfq5atxtBzNOPk5A_75nt01mq";
const SECURE_GAME_SERVICE = true;

(() => {
  const tg = window.Telegram && window.Telegram.WebApp;
  const rawUser = tg && tg.initData && tg.initDataUnsafe && tg.initDataUnsafe.user;
  const identity = rawUser && rawUser.id ? {
    telegram_id: rawUser.id,
    first_name: rawUser.first_name || "",
    username: rawUser.username || "",
    photo_url: rawUser.photo_url || ""
  } : null;

  let client = null;
  let gamesPlayed = 0;
  let saveTimer = null;
  let pendingSave = null;
  let lastSaveAt = 0;
  let serviceTimeOffset = 0;

  try {
    if (identity && !SECURE_GAME_SERVICE && window.supabase && typeof window.supabase.createClient === "function") {
      client = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
    }
  } catch (e) {}

  async function upsertAndLoad() {
    if (SECURE_GAME_SERVICE) return (await callGameService("player")).data ?? null;
    if (!identity || !client) return null;
    try {
      await client.from("players").upsert({
        telegram_id: identity.telegram_id,
        first_name: identity.first_name,
        username: identity.username,
        photo_url: identity.photo_url
      }, { onConflict: "telegram_id" });

      const { data, error } = await client
        .from("players")
        .select("telegram_id,first_name,username,photo_url,games_played,current_pgn,clock_w,clock_b")
        .eq("telegram_id", identity.telegram_id)
        .single();
      if (error) return null;
      gamesPlayed = Number(data.games_played) || 0;
      return data;
    } catch (e) {
      return null;
    }
  }

  function queueSave(pgn, clockW, clockB) {
    if (!identity || (!SECURE_GAME_SERVICE && !client)) return;
    pendingSave = { pgn, clockW, clockB };
    if (saveTimer) clearTimeout(saveTimer);
    const delay = Math.max(0, 1000 - (Date.now() - lastSaveAt));
    saveTimer = setTimeout(flushSave, delay);
  }

  async function flushSave() {
    if (!identity || !pendingSave || (!SECURE_GAME_SERVICE && !client)) return;
    const save = pendingSave;
    pendingSave = null;
    saveTimer = null;
    lastSaveAt = Date.now();
    if (SECURE_GAME_SERVICE) {
      await callGameService("save-player", { pgn: save.pgn, clockW: Math.round(save.clockW), clockB: Math.round(save.clockB) });
      return;
    }
    try {
      await client.from("players").update({
        current_pgn: save.pgn,
        clock_w: Math.round(save.clockW),
        clock_b: Math.round(save.clockB),
        updated_at: new Date().toISOString()
      }).eq("telegram_id", identity.telegram_id);
    } catch (e) {}
  }

  async function clearGame(incrementGamesPlayed) {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    pendingSave = null;
    if (SECURE_GAME_SERVICE) {
      await callGameService("clear-player", { incrementGamesPlayed });
      return;
    }
    if (!identity || !client) return;
    if (incrementGamesPlayed) gamesPlayed += 1;
    try {
      await client.from("players").update({
        games_played: gamesPlayed,
        current_pgn: "",
        clock_w: null,
        clock_b: null,
        updated_at: new Date().toISOString()
      }).eq("telegram_id", identity.telegram_id);
    } catch (e) {}
  }

  function randomGameId() {
    const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    const random = new Uint8Array(8);
    do crypto.getRandomValues(random); while (random.some(byte => byte >= 248));
    return Array.from(random, byte => chars[byte % chars.length]).join("");
  }

  async function withGameTimeout(request) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      return await request(controller.signal);
    } finally {
      clearTimeout(timer);
    }
  }

  function gameRequest(query) {
    return withGameTimeout(signal => query.abortSignal(signal));
  }

  async function callGameService(action, fields = {}) {
    if (!identity) return { error: "Open Chess Mini in Telegram" };
    try {
      return await withGameTimeout(async signal => {
        const startedAt = Date.now();
        const response = await fetch(`${SUPABASE_URL}/functions/v1/chess-game`, {
          method: "POST",
          headers: { "Content-Type": "application/json", apikey: SUPABASE_PUBLISHABLE_KEY },
          body: JSON.stringify({ action, initData: tg.initData, ...fields }),
          signal
        });
        const result = await response.json();
        if (Number.isFinite(result.serverNow)) serviceTimeOffset = result.serverNow - (startedAt + Date.now()) / 2;
        return response.ok ? result : { error: result.error || "Game service unavailable", status: response.status };
      });
    } catch (error) {
      return { error };
    }
  }

  async function createGame(minutes = 10) {
    if (SECURE_GAME_SERVICE) return (await callGameService("create", { minutes })).data ?? null;
    if (!identity || !client) return null;
    if (![3, 5, 10].includes(minutes)) return null;
    try {
      const id = randomGameId();
      const clock = minutes * 60000;
      const { data, error } = await gameRequest(client.from("games").insert({
        id,
        white_id: String(identity.telegram_id),
        black_id: "",
        fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
        pgn: `[TimeControl "${minutes * 60}"]\n\n*`,
        status: "waiting",
        clock_w: clock,
        clock_b: clock,
        last_move_ms: null,
        white_name: identity.first_name,
        black_name: "",
        result: null
      }).select("*").single());
      if (error) return null;
      return data;
    } catch (e) {
      return null;
    }
  }

  async function loadGame(id) {
    if (SECURE_GAME_SERVICE) return await callGameService("load", { id });
    if (!client) return { error: new Error("Supabase is unavailable") };
    try {
      return await gameRequest(client.from("games").select("*").eq("id", id).maybeSingle());
    } catch (error) {
      return { error };
    }
  }

  async function joinGame(row) {
    if (SECURE_GAME_SERVICE) return (await callGameService("join", { id: row.id })).data ?? null;
    if (!identity || !client) return null;
    try {
      const claim = client.from("games").update({
        black_id: String(identity.telegram_id),
        black_name: identity.first_name,
        status: "active"
      }).eq("id", row.id).eq("status", "waiting");
      const vacant = row.black_id == null ? claim.is("black_id", null) : claim.eq("black_id", "");
      const { data, error } = await gameRequest(vacant.select("*").maybeSingle());
      if (error) return null;
      return data;
    } catch (e) {
      return null;
    }
  }

  async function updateGame(row, changes, command) {
    if (SECURE_GAME_SERVICE) {
      const response = await callGameService("command", { id: row.id, command: { ...command, expectedFen: row.fen } });
      return response.data ?? null;
    }
    if (!client) return null;
    try {
      const update = client.from("games").update(changes).eq("id", row.id).eq("status", "active");
      const unchanged = row.fen == null ? update.is("fen", null) : update.eq("fen", row.fen);
      const { data, error } = await gameRequest(unchanged.select("*").maybeSingle());
      if (error) return null;
      return data;
    } catch (e) {
      return null;
    }
  }

  async function requestRematch(id) {
    if (SECURE_GAME_SERVICE) return (await callGameService("rematch", { id })).data ?? null;
    if (!client || !identity) return null;
    try {
      const { data, error } = await gameRequest(client.rpc("request_friend_rematch", {
        p_game_id: id,
        p_player_id: String(identity.telegram_id),
        p_new_game_id: randomGameId()
      }));
      return error ? null : data;
    } catch {
      return null;
    }
  }

  let gameChannel = null;
  let channelSequence = 0;
  function unsubscribeGame() {
    if (!gameChannel) return;
    const channel = gameChannel;
    gameChannel = null;
    client.removeChannel(channel);
  }

  function subscribeGame(id, onRow, onConnection) {
    if (!client) return null;
    unsubscribeGame();
    try {
      gameChannel = client.channel(`game-${id}-${++channelSequence}`)
        .on("postgres_changes", { event: "UPDATE", schema: "public", table: "games", filter: `id=eq.${id}` }, onRow)
        .subscribe(onConnection);
      return gameChannel;
    } catch (e) {
      if (onConnection) onConnection("CHANNEL_ERROR");
      return null;
    }
  }

  window.ChessMiniSupabase = {
    getIdentity: () => identity,
    getGameTime: () => Date.now() + serviceTimeOffset,
    usesSecureGameService: SECURE_GAME_SERVICE,
    upsertAndLoad,
    queueSave,
    clearGame,
    createGame,
    enterQuickPlay: async (minutes, rated) => (await callGameService("quick-play", { minutes, rated })).data ?? null,
    leaveQuickPlay: async id => (await callGameService("leave-queue", { id })).data ?? null,
    loadProfile: () => callGameService("profile"),
    friends: (action, fields) => callGameService(`friend-${action}`, fields),
    prepareResultShare: async id => (await callGameService("share-result", { id })).data ?? null,
    loadGame,
    joinGame,
    updateGame,
    requestRematch,
    subscribeGame,
    unsubscribeGame
  };

  window.addEventListener("pagehide", () => {
    if (pendingSave) flushSave();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && pendingSave) flushSave();
  });
})();
