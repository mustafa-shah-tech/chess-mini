import { createPosition } from "./rules.mjs";

export function challengeCutoff() {
  return new Date(Date.now() - 86400000).toISOString();
}

function friendPair(db, id, other) {
  const [member_a, member_b] = [id, other].sort();
  return { member_a, member_b, query: () => db.from("chess_friendships") };
}

export async function areFriends(db, id, other) {
  const { member_a, member_b, query } = friendPair(db, id, other);
  const { data, error } = await query().select("accepted_at").eq("member_a", member_a).eq("member_b", member_b).maybeSingle();
  return { error, accepted: Boolean(data?.accepted_at) };
}

export async function friendAction(db, identity, body, newId) {
  const id = String(identity.telegram_id);
  if (body.action === "friend-list") {
    const saved = await db.from("players").upsert(identity, { onConflict: "telegram_id" });
    if (saved.error) return saved;
    const [pairs, challenges] = await Promise.all([
      db.from("chess_friendships").select("member_a,member_b,requested_by,accepted_at")
        .or(`member_a.eq.${id},member_b.eq.${id}`).order("created_at", { ascending: false }).limit(200),
      db.from("games").select("id,white_id,white_name,invited_player_id,clock_w")
        .or(`white_id.eq.${id},invited_player_id.eq.${id}`).not("invited_player_id", "is", null)
        .eq("status", "waiting").gte("invited_at", challengeCutoff()).order("invited_at", { ascending: false }).limit(30)
    ]);
    if (pairs.error) return pairs;
    if (challenges.error) return challenges;
    const contacts = pairs.data.map(row => ({
      id: row.member_a === id ? row.member_b : row.member_a,
      status: row.accepted_at ? "accepted" : row.requested_by === id ? "outgoing" : "incoming"
    }));
    const ids = contacts.map(contact => contact.id);
    const profiles = ids.length ? await db.from("players").select("telegram_id,first_name,username").in("telegram_id", ids) : { data: [] };
    if (profiles.error) return profiles;
    const names = new Map(profiles.data.map(profile => [String(profile.telegram_id), profile]));
    return { data: {
      contacts: contacts.map(contact => ({ ...contact, name: names.get(contact.id)?.first_name || "Chess player", username: names.get(contact.id)?.username || "" })),
      challenges: challenges.data.map(row => ({ id: row.id, incoming: row.invited_player_id === id,
        name: row.invited_player_id === id ? row.white_name : names.get(row.invited_player_id)?.first_name,
        minutes: row.clock_w / 60000 }))
    } };
  }

  if (body.action === "friend-dismiss-challenge") {
    if (typeof body.id !== "string" || !/^[A-Za-z0-9]{8}$/.test(body.id)) return { error: "Invalid game ID", status: 400 };
    const match = await db.from("games").select("white_id,invited_player_id").eq("id", body.id).eq("status", "waiting")
      .not("invited_player_id", "is", null).or(`white_id.eq.${id},invited_player_id.eq.${id}`).maybeSingle();
    if (match.error || !match.data) return match;
    const side = match.data.white_id === id ? "white_id" : "invited_player_id";
    return await db.from("games").update({ status: "finished" }).eq("id", body.id).eq("status", "waiting")
      .eq(side, id).not("invited_player_id", "is", null).select("id").maybeSingle();
  }

  let other = body.friendId;
  if (body.action === "friend-request") {
    if (typeof body.id === "string" && /^[A-Za-z0-9]{8}$/.test(body.id)) {
      const match = await db.from("games").select("white_id,black_id").eq("id", body.id).in("status", ["active", "finished"])
        .or(`white_id.eq.${id},black_id.eq.${id}`).maybeSingle();
      if (match.error) return match;
      other = match.data?.white_id === id ? match.data.black_id : match.data?.white_id;
    } else {
      const username = typeof body.username === "string" ? body.username.trim().replace(/^@/, "") : "";
      if (!/^[A-Za-z0-9_]{4,32}$/.test(username)) return { error: "Enter a Telegram username.", status: 400 };
      const match = await db.from("players").select("telegram_id").ilike("username", username.replaceAll("_", "\\_")).limit(2);
      if (match.error) return match;
      other = match.data.length === 1 ? String(match.data[0].telegram_id) : null;
    }
    if (!other) return { error: "Player not found. Ask them to open Friends in Chess Mini.", status: 404 };
  }

  if (typeof other !== "string" || !/^[1-9][0-9]{0,15}$/.test(other) || other === id) {
    return { error: "Choose another player.", status: 400 };
  }
  const { member_a, member_b, query } = friendPair(db, id, other);
  if (body.action === "friend-request") {
    const saved = await db.from("players").upsert(identity, { onConflict: "telegram_id" });
    if (saved.error) return saved;
    const created = await query().upsert({ member_a, member_b, requested_by: id }, {
      onConflict: "member_a,member_b", ignoreDuplicates: true
    });
    if (created.error) return created;
    const result = await query().select("requested_by,accepted_at").eq("member_a", member_a).eq("member_b", member_b).maybeSingle();
    if (result.error || !result.data) return result;
    return { data: { status: result.data.accepted_at ? "accepted" : result.data.requested_by === id ? "outgoing" : "incoming" } };
  }
  if (body.action === "friend-accept") {
    return await query().update({ accepted_at: new Date().toISOString() })
      .eq("member_a", member_a).eq("member_b", member_b).eq("requested_by", other).is("accepted_at", null)
      .select("accepted_at").maybeSingle();
  }
  if (body.action === "friend-remove") {
    const result = await query().delete().eq("member_a", member_a).eq("member_b", member_b);
    if (result.error) return result;
    const close = (from, to) => db.from("games").update({ status: "finished" }).eq("status", "waiting")
      .eq("white_id", from).eq("invited_player_id", to);
    const closed = await Promise.all([close(id, other), close(other, id)]);
    return closed.find(result => result.error) || { data: true };
  }
  if (body.action === "friend-challenge") {
    if (![3, 5, 10].includes(body.minutes)) return { error: "Invalid time control.", status: 400 };
    const friendship = await areFriends(db, id, other);
    if (friendship.error) return friendship;
    if (!friendship.accepted) return { error: "Accept the friend request before challenging this player.", status: 403 };
    const waiting = () => db.from("games").select("*").eq("white_id", id).eq("invited_player_id", other).eq("status", "waiting").maybeSingle();
    const expired = await db.from("games").update({ status: "finished" }).eq("white_id", id)
      .eq("invited_player_id", other).eq("status", "waiting").lt("invited_at", challengeCutoff());
    if (expired.error) return expired;
    const existing = await waiting();
    if (existing.error || existing.data) return existing;
    const game = await db.from("games").insert({ ...createPosition(body.minutes), id: newId(), white_id: id,
      white_name: identity.first_name, black_id: "", black_name: "", status: "waiting", invited_player_id: other,
      invited_at: new Date().toISOString() }).select("*").single();
    if (game.error?.code === "23505") {
      const concurrent = await waiting();
      if (concurrent.data || concurrent.error) return concurrent;
    }
    return game;
  }
  return { error: "Invalid friend action.", status: 400 };
}
