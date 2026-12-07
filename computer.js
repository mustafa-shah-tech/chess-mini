importScripts("https://cdnjs.cloudflare.com/ajax/libs/chess.js/0.10.3/chess.min.js");

const pieceValue = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };

function evaluate(game, computerColor) {
  if (game.in_checkmate()) return game.turn() === computerColor ? -100000 : 100000;
  if (game.in_draw()) return 0;
  let score = 0;
  for (const [rank, row] of game.board().entries()) {
    for (const [file, piece] of row.entries()) {
      if (!piece) continue;
      const centered = 7 - Math.abs(rank - 3.5) - Math.abs(file - 3.5);
      const positional = piece.type === "k" ? 0 : centered * 4;
      score += (pieceValue[piece.type] + positional) * (piece.color === computerColor ? 1 : -1);
    }
  }
  return score;
}

function chooseMove(position) {
  const game = new Chess(position);
  const color = game.turn();
  let bestMove = null;
  let bestScore = -Infinity;
  for (const move of game.moves({ verbose: true })) {
    game.move(move);
    const replies = game.moves({ verbose: true });
    let score = replies.length ? Infinity : evaluate(game, color);
    for (const reply of replies) {
      game.move(reply);
      score = Math.min(score, evaluate(game, color));
      game.undo();
      if (score <= bestScore) break;
    }
    game.undo();
    if (score > bestScore) {
      bestScore = score;
      bestMove = move;
    }
  }
  return bestMove;
}

self.onmessage = ({ data }) => self.postMessage(chooseMove(data.fen));
