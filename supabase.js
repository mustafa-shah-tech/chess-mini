const SUPABASE_URL = "https://ussedaqmldddoccvehmf.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_v3gt8nbfq5atxtBzNOPk5A_75nt01mq";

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

  try {
    if (identity && window.supabase && typeof window.supabase.createClient === "function") {
      client = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
    }
  } catch (e) {}

  async function upsertAndLoad() {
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
    if (!identity || !client) return;
    pendingSave = { pgn, clockW, clockB };
    if (saveTimer) clearTimeout(saveTimer);
    const delay = Math.max(0, 1000 - (Date.now() - lastSaveAt));
    saveTimer = setTimeout(flushSave, delay);
  }

  async function flushSave() {
    if (!identity || !client || !pendingSave) return;
    const save = pendingSave;
    pendingSave = null;
    saveTimer = null;
    lastSaveAt = Date.now();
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
    let id = "";
    for (let i = 0; i < 8; i++) id += chars[Math.floor(Math.random() * chars.length)];
    return id;
  }

  async function gameRequest(query) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      return await query.abortSignal(controller.signal);
    } finally {
      clearTimeout(timer);
    }
  }

  async function createGame(minutes = 10) {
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
    if (!client) return { error: new Error("Supabase is unavailable") };
    try {
      return await gameRequest(client.from("games").select("*").eq("id", id).maybeSingle());
    } catch (error) {
      return { error };
    }
  }

  async function joinGame(row) {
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

  async function updateGame(row, changes) {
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
    upsertAndLoad,
    queueSave,
    clearGame,
    createGame,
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
