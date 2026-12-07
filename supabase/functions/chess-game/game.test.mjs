import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import chess from "npm:chess.js@0.10.3";
import { telegramIdentity } from "./telegram.mjs";
import { applyCommand, createPosition } from "./rules.mjs";

const now = 1800000000000;
const botToken = "test-token";

function signTelegramData(authDate) {
  const data = new URLSearchParams({ auth_date: String(authDate), user: JSON.stringify({ id: 7, first_name: "Guest" }) });
  const check = `auth_date=${data.get("auth_date")}\nuser=${data.get("user")}`;
  const secret = createHmac("sha256", "WebAppData").update(botToken).digest();
  data.set("hash", createHmac("sha256", secret).update(check).digest("hex"));
  return data;
}

Deno.test("verifies the bot signature and rejects tampered, expired, and ambiguous launch data", async () => {
  const data = signTelegramData(now / 1000);
  assert.equal((await telegramIdentity(data.toString(), botToken, now)).telegram_id, 7);
  assert.equal(await telegramIdentity(data.toString(), "another-token", now), null);
  assert.equal(await telegramIdentity(data.toString(), botToken, now + 86401000), null);
  data.append("user", data.get("user"));
  assert.equal(await telegramIdentity(data.toString(), botToken, now), null);
  data.set("user", JSON.stringify({ id: 8 }));
  assert.equal(await telegramIdentity(data.toString(), botToken, now), null);
});

function newMatch() {
  return { ...createPosition(3), status: "active", white_id: "1", black_id: "2" };
}

function move(row, player, from, to, at) {
  return applyCommand(chess.Chess, row, player, { type: "move", expectedFen: row.fen, from, to }, at);
}

Deno.test("uses the assigned player, current position, and legal move rules", () => {
  const row = newMatch();
  assert.equal(move(row, "3", "e2", "e4", now), null);
  assert.equal(move(row, "2", "e7", "e5", now), null);
  assert.equal(move(row, "1", "e2", "e5", now), null);
  const legal = move(row, "1", "e2", "e4", now);
  assert.equal(legal.clock_w, 180000);
  assert.equal(legal.clock_b, 180000);
  assert.equal(legal.last_move_ms, now);
  assert.match(legal.pgn, /TimeControl "180"/);
  assert.equal(applyCommand(chess.Chess, { ...row, ...legal }, "2", {
    type: "move", expectedFen: row.fen, from: "e7", to: "e5"
  }, now + 1000), null);
});

Deno.test("keeps authoritative clocks and finds checkmate on the finishing move", () => {
  let row = newMatch();
  row = { ...row, ...move(row, "1", "f2", "f3", now) };
  row = { ...row, ...move(row, "2", "e7", "e5", now + 5000) };
  assert.equal(row.clock_b, 175000);
  row = { ...row, ...move(row, "1", "g2", "g4", now + 10000) };
  row = { ...row, ...move(row, "2", "d8", "h4", now + 20000) };
  assert.equal(row.clock_b, 165000);
  assert.equal(row.result, "black");
  assert.equal(row.status, "finished");
});

Deno.test("determines timeout and resignation results on the server", () => {
  const row = newMatch();
  const afterFirstMove = { ...row, ...move(row, "1", "e2", "e4", now) };
  const timeout = { type: "timeout", expectedFen: afterFirstMove.fen };
  assert.equal(applyCommand(chess.Chess, afterFirstMove, "1", timeout, now + 179999), null);
  const expired = applyCommand(chess.Chess, afterFirstMove, "1", timeout, now + 180000);
  assert.equal(expired.result, "white");
  assert.equal(expired.clock_b, 0);
  assert.equal(applyCommand(chess.Chess, afterFirstMove, "1", {
    type: "resign", expectedFen: afterFirstMove.fen
  }, now + 1000).result, "black");
});
