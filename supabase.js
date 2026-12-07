const SUPABASE_URL = "https://ussedaqmldddoccvehmf.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_v3gt8nbfq5atxtBzNOPk5A_75nt01mq";

(() => {
  const tg = window.Telegram && window.Telegram.WebApp;
  const rawUser = tg && tg.initDataUnsafe && tg.initDataUnsafe.user;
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

  window.ChessMiniSupabase = {
    getIdentity: () => identity,
    upsertAndLoad,
    queueSave,
    clearGame
  };

  window.addEventListener("pagehide", () => {
    if (pendingSave) flushSave();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && pendingSave) flushSave();
  });
})();
