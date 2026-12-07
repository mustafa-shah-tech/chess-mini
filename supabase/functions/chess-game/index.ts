import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import chess from "npm:chess.js@0.10.3";
import { telegramIdentity } from "./telegram.mjs";
import { applyCommand, createPosition, playerColor } from "./rules.mjs";
import { areFriends, challengeCutoff, friendAction } from "./friends.mjs";

const botToken = Deno.env.get("TELEGRAM_BOT_TOKEN");
const url = Deno.env.get("SUPABASE_URL");
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const client = url && serviceKey ? createClient(url, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false }
}) : null;
const origins = new Set((Deno.env.get("CHESS_WEB_ORIGINS") || "https://mustafa-shah-tech.github.io").split(",").map(origin => origin.trim()));
const gameId = /^[A-Za-z0-9]{8}$/;
const playerFields = "telegram_id,first_name,username,photo_url,games_played,current_pgn,clock_w,clock_b";
const miniAppUrl = "https://t.me/shahchess_bot/play";

function newGameId() {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const random = new Uint8Array(8);
  do crypto.getRandomValues(random); while (random.some(byte => byte >= 248));
  return Array.from(random, byte => chars[byte % chars.length]).join("");
}

type Identity = NonNullable<Awaited<ReturnType<typeof telegramIdentity>>>;
type Body = {
  action?: string;
  initData?: string;
  minutes?: number;
  rated?: boolean;
  friendId?: string;
  username?: string;
  id?: string;
  pgn?: string;
  clockW?: number;
  clockB?: number;
  incrementGamesPlayed?: boolean;
  command?: { type: string; expectedFen: string; from?: string; to?: string; promotion?: string };
};
type ActionResponse = { data?: unknown; error?: string | { code: string } | null; status?: number };

async function prepareResultShare(row: Record<string, string>, identity: Identity) {
  const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const white = row.white_name || "White";
  const black = row.black_name || "Black";
  const result = row.result === "draw" ? "Draw" : row.result === "white" ? `${white} wins` : `${black} wins`;
  const response = await fetch(`https://api.telegram.org/bot${botToken}/savePreparedInlineMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      user_id: identity.telegram_id,
      allow_user_chats: true,
      allow_group_chats: true,
      result: {
        type: "article", id: row.id, title: "Chess Mini result", description: result,
        input_message_content: {
          message_text: `<b>Chess Mini</b>\n${escape(white)} vs ${escape(black)}\n<b>${escape(result)}</b>`,
          parse_mode: "HTML"
        },
        reply_markup: { inline_keyboard: [[{ text: "Open Chess Mini", url: miniAppUrl }]] }
      }
    }),
    signal: AbortSignal.timeout(5000)
  });
  if (!response.ok) return { data: null };
  const body = await response.json();
  return { data: typeof body.result?.id === "string" ? body.result.id : null };
}

async function runAction(db: NonNullable<typeof client>, identity: Identity, body: Body): Promise<ActionResponse> {
  const id = String(identity.telegram_id);
  if (typeof body.action === "string" && body.action.startsWith("friend-")) return await friendAction(db, identity, body, newGameId);
  if (body.action === "profile") {
    const participant = `white_id.eq.${id},black_id.eq.${id}`;
    const signal = AbortSignal.timeout(4500);
    const total = () => db.from("games").select("id", { count: "exact", head: true }).eq("status", "finished").abortSignal(signal);
    const [rating, history, wins, draws, losses] = await Promise.all([
      db.from("chess_ratings").select("rating,games_played").eq("telegram_id", id).abortSignal(signal).maybeSingle(),
      db.from("games").select("id,white_id,black_id,white_name,black_name,result,finished_at,last_move_ms,quick_play,rated,white_rating_delta,black_rating_delta,pgn")
        .or(participant).eq("status", "finished").in("result", ["white", "black", "draw"])
        .order("finished_at", { ascending: false, nullsFirst: false }).order("last_move_ms", { ascending: false, nullsFirst: false }).order("id").limit(30).abortSignal(signal),
      total().or(`and(white_id.eq.${id},result.eq.white),and(black_id.eq.${id},result.eq.black)`),
      total().or(participant).eq("result", "draw"),
      total().or(`and(white_id.eq.${id},result.eq.black),and(black_id.eq.${id},result.eq.white)`)
    ]);
    const counts = [wins, draws, losses];
    const recordAvailable = counts.every(result => !result.error && result.count !== null);
    const errors = Object.entries({ rating, history, wins, draws, losses }).flatMap(([section, result]) =>
      result.error ? [{ section, code: result.error.code || result.status }] : []
    );
    if (errors.length) console.warn("Partial chess profile", errors);
    return { data: {
      identity: { first_name: identity.first_name, username: identity.username, photo_url: identity.photo_url },
      rating: rating.error ? null : rating.data?.rating ?? 1200,
      ratedGames: rating.error ? null : rating.data?.games_played ?? 0,
      record: recordAvailable ? { wins: wins.count, draws: draws.count, losses: losses.count } : null,
      history: history.error ? null : (history.data ?? []).map(({ pgn, ...row }) => ({
        ...row, minutes: Number(/^\[TimeControl "(180|300|600)"\]/m.exec(pgn || "")?.[1] || 600) / 60
      }))
    } };
  }
  if (body.action === "player") {
    return await db.from("players").upsert(identity, { onConflict: "telegram_id" }).select(playerFields).single();
  }
  if (body.action === "save-player" || body.action === "clear-player") {
    const updated_at = new Date().toISOString();
    if (body.action === "save-player") {
      const { pgn, clockW, clockB } = body;
      if (typeof pgn !== "string" || pgn.length > 100000 || typeof clockW !== "number" || typeof clockB !== "number"
        || !Number.isSafeInteger(clockW) || !Number.isSafeInteger(clockB) || Math.min(clockW, clockB) < 0
        || Math.max(clockW, clockB) > 600000) return { error: "Invalid saved game", status: 400 };
      return await db.from("players").update({ current_pgn: pgn, clock_w: clockW, clock_b: clockB, updated_at }).eq("telegram_id", id);
    }
    return await db.rpc("clear_chess_saved_game", { p_player_id: id, p_increment: body.incrementGamesPlayed === true });
  }
  if (body.action === "create" || body.action === "quick-play") {
    const minutes = body.minutes;
    if (minutes !== 3 && minutes !== 5 && minutes !== 10) return { error: "Invalid time control", status: 400 };
    if (body.action === "quick-play") {
      return await db.rpc("enter_chess_queue", {
        p_player_id: id, p_player_name: identity.first_name, p_seconds: minutes * 60, p_new_game_id: newGameId(), p_rated: body.rated === true
      });
    }
    return await db.from("games").insert({
      ...createPosition(minutes), id: newGameId(), white_id: id, white_name: identity.first_name,
      black_id: "", black_name: "", status: "waiting"
    }).select("*").single();
  }

  if (typeof body.id !== "string" || !gameId.test(body.id)) return { error: "Invalid game ID", status: 400 };
  const match = await db.from("games").select("*").eq("id", body.id).maybeSingle();
  if (match.error) return match;
  const row = match.data;
  if (!row) return { data: null };
  const color = playerColor(row, id);
  const targeted = Boolean(row.invited_player_id);
  const cutoff = challengeCutoff();
  const invited = row.invited_player_id === id && Date.parse(row.invited_at) >= Date.parse(cutoff);
  const vacant = row.status === "waiting" && !row.black_id && !row.quick_play && (!targeted || invited);
  if (body.action === "load") {
    if (color === "w" && targeted && row.status === "waiting" && Date.parse(row.invited_at) < Date.parse(cutoff)) {
      const expired = await db.from("games").update({ status: "finished" }).eq("id", row.id).eq("status", "waiting")
        .lt("invited_at", cutoff).select("*").maybeSingle();
      if (expired.error || expired.data) return expired;
    }
    if (color === "w" && row.quick_play && row.status === "waiting"
      && Date.now() - Date.parse(row.queue_seen_at) >= 15000) {
      const refreshed = await db.from("games").update({ queue_seen_at: new Date().toISOString() })
        .eq("id", row.id).eq("status", "waiting").select("*").maybeSingle();
      if (refreshed.error || refreshed.data) return refreshed;
    }
    return { data: color || vacant ? row : null };
  }
  if (body.action === "join") {
    if (color === "b") return { data: row };
    if (!vacant || color) return { data: null };
    if (targeted) {
      const friendship = await areFriends(db, id, row.white_id);
      if (friendship.error) return friendship;
      if (!friendship.accepted) return { data: null };
    }
    let claim = db.from("games").update({ black_id: id, black_name: identity.first_name, status: "active" })
      .eq("id", row.id).eq("status", "waiting");
    if (targeted) claim = claim.eq("invited_player_id", id).gte("invited_at", cutoff);
    return await (row.black_id == null ? claim.is("black_id", null) : claim.eq("black_id", "")).select("*").maybeSingle();
  }
  if (!color) return { data: null };
  if (body.action === "share-result") {
    if (row.status !== "finished" || !["white", "black", "draw"].includes(row.result)) return { data: null };
    return await prepareResultShare(row, identity);
  }
  if (body.action === "leave-queue" && color === "w" && row.quick_play) {
    if (row.status !== "waiting") return { data: row };
    return await db.from("games").update({ status: "finished" }).eq("id", row.id).eq("status", "waiting")
      .select("*").maybeSingle();
  }
  if (body.action === "rematch") {
    return await db.rpc("request_friend_rematch", { p_game_id: row.id, p_player_id: id, p_new_game_id: newGameId() });
  }
  if (body.action === "command" && body.command && ["move", "resign", "timeout"].includes(body.command.type)) {
    const changes = applyCommand(chess.Chess, row, id, body.command, Date.now());
    if (!changes) return { data: null };
    return await db.from("games").update(changes).eq("id", row.id).eq("status", "active").eq("fen", row.fen)
      .select("*").maybeSingle();
  }
  return { error: "Invalid action", status: 400 };
}

Deno.serve(async request => {
  const origin = request.headers.get("origin");
  const headers = new Headers({ "content-type": "application/json", "cache-control": "no-store", vary: "Origin" });
  if (origin && !origins.has(origin)) return new Response(null, { status: 403, headers });
  if (origin) headers.set("access-control-allow-origin", origin);
  headers.set("access-control-allow-headers", "apikey, content-type");
  headers.set("access-control-allow-methods", "POST, OPTIONS");
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });

  const send = (payload: object, status = 200) => new Response(JSON.stringify(payload), { status, headers });
  if (request.method !== "POST") return send({ error: "Use POST" }, 405);
  if (!client || !botToken) return send({ error: "Game service is not configured" }, 503);
  const text = await request.text();
  if (text.length > 120000) return send({ error: "Request is too large" }, 413);

  let body: Body;
  try {
    body = JSON.parse(text);
  } catch {
    return send({ error: "Invalid request" }, 400);
  }
  const identity = await telegramIdentity(body?.initData, botToken);
  if (!identity) return send({ error: "Open Chess Mini in Telegram again" }, 401);
  try {
    const response = await runAction(client, identity, body);
    if (typeof response.error === "string") return send({ error: response.error }, response.status);
    if (response.error) {
      console.error("Chess database request failed", response.error.code);
      return send({ error: "Game service could not save or load your request" }, 502);
    }
    return send({ data: response.data ?? null, serverNow: Date.now() });
  } catch {
    return send({ error: "Game service could not complete your request" }, 502);
  }
});
