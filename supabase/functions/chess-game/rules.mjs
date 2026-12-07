const startFen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const squares = /^[a-h][1-8]$/;

export function createPosition(minutes) {
  const clock = minutes * 60000;
  return {
    fen: startFen,
    pgn: `[TimeControl "${minutes * 60}"]\n\n*`,
    clock_w: clock,
    clock_b: clock,
    last_move_ms: null,
    result: null
  };
}

export function playerColor(row, playerId) {
  if (row.white_id === playerId) return "w";
  if (row.black_id === playerId) return "b";
  return null;
}

export function applyCommand(Chess, row, playerId, command, now) {
  const color = playerColor(row, playerId);
  if (!color || row.status !== "active" || typeof row.fen !== "string" || row.fen !== command.expectedFen) return null;

  const game = new Chess();
  if ((!row.pgn || !game.load_pgn(row.pgn) || game.fen() !== row.fen) && !game.load(row.fen)) return null;
  const turn = game.turn();
  const other = turn === "w" ? "black" : "white";
  const clocks = { clock_w: row.clock_w, clock_b: row.clock_b };
  if (row.last_move_ms != null) {
    const key = `clock_${turn}`;
    clocks[key] = Math.max(0, clocks[key] - Math.max(0, now - row.last_move_ms));
    if (clocks[key] === 0) return { ...clocks, status: "finished", result: other };
  }

  if (command.type === "resign") {
    return { ...clocks, status: "finished", result: color === "w" ? "black" : "white" };
  }
  if (command.type !== "move" || turn !== color || !squares.test(command.from) || !squares.test(command.to)) return null;
  if (!game.move({ from: command.from, to: command.to, promotion: command.promotion })) return null;

  const result = game.in_checkmate() ? (color === "w" ? "white" : "black") : game.in_draw() ? "draw" : null;
  return {
    ...clocks,
    fen: game.fen(),
    pgn: game.pgn(),
    last_move_ms: now,
    status: result ? "finished" : "active",
    result
  };
}
