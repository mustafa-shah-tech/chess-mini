const MATE_PUZZLES = [
  "7k/8/5KQ1/8/8/8/8/8 w - - 0 1",
  "6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1",
  "8/8/8/8/8/7K/4N3/5N1k w - - 0 1",
  "8/8/8/8/8/5kq1/8/7K b - - 0 1",
  "2Q5/kP6/3K4/8/8/8/8/8 w - - 0 1",
  "8/8/8/8/5R2/6KB/8/7k w - - 0 1",
  "8/8/8/8/1N6/B7/2K5/k7 w - - 0 1"
];

function todayPuzzleIndex(now = new Date()) {
  const day = Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000);
  return day % MATE_PUZZLES.length;
}
