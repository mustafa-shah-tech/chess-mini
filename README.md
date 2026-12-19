# Chess Mini

A chess game that runs inside Telegram as a Mini App. Tap the bot, send an invite link to a friend, and play live.

- Bot: @shahchess_bot
- Play: https://t.me/shahchess_bot/play
- Live site (GitHub Pages): https://mustafa-shah-tech.github.io/chess-mini/
- [Repository](https://github.com/mustafa-shah-tech/chess-mini)

## Status

The Telegram Mini App is described as in testing. Online gameplay and Telegram integration require the configured backend; consult the test checklist below.

## What is done

- Telegram bot created in BotFather (@shahchess_bot) and linked to the Mini App with short name `play`
- Chess.com inspired UI: green and cream board, charcoal background, rounded buttons
- Full chess rules through chess.js: legal moves, check, checkmate, stalemate, draws, castling, en passant, promotion picker
- Tap to move and drag and drop
- Legal move dots, last move highlight, red glow on a king in check
- Player bars with captured pieces and material score
- 3, 5, and 10 minute clocks for friend games, starting after White's first move
- Move list, move sounds, resign, flip board, new game
- Three board themes (green, brown, blue), saved on the device
- Daily mate-in-one puzzle rotation and untimed games against a beginner computer opponent
- A Telegram home screen with dedicated Play, Practice, and Profile pages
- In-game Friends with requests, username lookup, and private 3-, 5-, or 10-minute challenges
- Finished online games can be shared into a Telegram chat from the result screen
- Profiles show Elo, the online win, draw, and loss record, recent form, and a rating trend
- Recent games can be filtered by mode and replayed with a move suggestion or copied as PGN
- Telegram identity: player name and photo shown in the player bar
- Save and resume the current pass and play game per Telegram user
- Online two-player games with Telegram invites, rematches, and casual or rated Quick Play
- Telegram-only gameplay: the public web page links visitors to the Mini App
- Fixed bugs: uneven board rows, off center move dots

## Built, testing in progress

- Telegram login and save and resume (Step 11)
- Online two player games (Step 12)

Test checklist for online play:

- Share invite opens the Telegram share sheet with a working link
- Second account joins as Black with a flipped board
- Moves appear on both phones within a few seconds
- Out of turn and wrong color moves are blocked
- Checkmate and resign show the result on both phones
- After both players choose rematch, the new game retains the time control and swaps colors
- Reopening the invite link resumes the same game
- Pass and play works in Telegram, and opening the web page directly sends visitors to the Mini App

## Tech stack

- Frontend: vanilla HTML, CSS, JavaScript (no frameworks, no build step)
- Chess rules: chess.js 0.10.3 (CDN)
- Pieces: Lichess cburnett SVG set (via jsDelivr)
- Backend: Supabase Postgres and the `chess-game` Edge Function
- Hosting: GitHub Pages (HTTPS, required by Telegram)
- Platform: Telegram Mini App (Telegram WebApp SDK)

## File structure

- `index.html`: page structure
- `style.css`: all styling
- `script.js`: board, rules, clocks, UI, game modes
- `supabase.js`: Supabase client, player save and load, online game create, join, subscribe, update
- `puzzles.js`: seven mate-in-one positions in a daily rotation
- `computer.js`: practice opponent running in a Web Worker
- `schema.sql`: `players` table
- `schema_games.sql`: extra columns for the `games` table
- `schema_rematches.sql`: rematch fields and atomic offer and acceptance
- `supabase/functions/chess-game`: game API that verifies Telegram identity and controls online matches
- `schema_secure_games.sql`: restricts direct game and player database access during the secure API cutover
- `schema_quick_play.sql`: casual matchmaking for 3-, 5-, and 10-minute games
- `schema_ratings.sql`: Elo ratings and result timestamps
- `schema_friends.sql`: private friendships and targeted challenges
- `AGENTS.md`: rules for AI coding agents

## Setup from scratch

1. Create a bot in @BotFather with `/newbot`.
2. Create a Supabase project. In the SQL Editor, run the `games` table setup, then `schema.sql`, `schema_games.sql`, and `schema_rematches.sql`. On an existing installation, apply `schema_rematches.sql` to enable rematches. Turn on RLS for new tables.
3. Put the Supabase project URL and the publishable key in `supabase.js`. Never put the secret key or the bot token in the repo.
4. Push the files to a public GitHub repo and turn on GitHub Pages (branch main, folder root).
5. In @BotFather send `/newapp`, pick the bot, add a title, description, a 640x360 photo, `/empty` for the GIF, the GitHub Pages URL, and the short name `play`.
6. Open https://t.me/shahchess_bot/play to test.

## How an online game works

1. Player A taps "Play a friend" and chooses 3, 5, or 10 minutes. A row is created in `games` with a random 8 character id.
2. Player A taps "Share invite" to open Telegram's share sheet with the link https://t.me/shahchess_bot/play?startapp=GAMEID
3. Player B taps the link, the app reads the start parameter and joins as Black.
4. The game service verifies the player and move, updates the position and clocks, and serves that state to both phones.
5. When the game ends, the row gets status `finished` and a result.

### Enable the secure game service

The production site uses the verified game service. To deploy it to a new Supabase project:

1. Apply `schema_rematches.sql`, `schema_quick_play.sql`, `schema_ratings.sql`, and `schema_friends.sql` to the Supabase project in that order if they have not been applied yet.
2. Set `TELEGRAM_BOT_TOKEN` in the Supabase Edge Function secrets. Supabase supplies the project URL and service-role key to the function environment. Set `CHESS_WEB_ORIGINS` only if the app needs to run from a different web origin.
3. Deploy `chess-game` using `supabase functions deploy chess-game --no-verify-jwt` from the linked project. The function verifies the original Telegram launch data on every request.
4. Publish the frontend with `SECURE_GAME_SERVICE` enabled in `supabase.js`, then apply `schema_secure_games.sql` to restrict direct database access. Reopen the Mini App in Telegram after the cutover.

For the production project, the GitHub Actions deployment workflow applies the migrations and deploys the function in `prepare` mode. Run `lockdown` after GitHub Pages serves the verified frontend. Use `function` for an Edge Function update that needs no database migration, or `friends` to apply the Friends migration and deploy the function.

The secure service supports friend games, rematches, and casual or rated Quick Play with 3-, 5-, and 10-minute clocks. Quick Play pairs players who choose the same clock and mode. Rated games use one shared Elo rating across time controls. Profile and history shows the last 30 finished online games, and saved move records can be replayed on the board. Clients refresh online state from the secure API every two seconds. Telegram launches older than 24 hours must be reopened to obtain fresh launch data.

## Roadmap (to do)

Gameplay:

5. Draw offers and takeback requests
6. Time control choice (1, 3, 5, 10 minutes, with increments)
7. Handle abandoned games and disconnects (timeout, auto resign)
8. PGN export
9. Leaderboard
10. Stronger computer opponents with selectable difficulty

Bot and polish:

11. Bot commands (/start, /play, /stats) and a welcome message, using Node.js with grammY
12. Inline sharing so players can invite from any chat
13. Piece slide animation, sound on and off toggle, haptic feedback
14. Emoji reactions or quick chat during a game
15. Better cover image, bot profile picture, bot description in BotFather
16. Add a license

## Credits

- chess.js by Jeff Hlywa (BSD license)
- Piece set cburnett by Colin M. L. Burnett (CC BY-SA 3.0), from Lichess
- Telegram Mini Apps platform
- Supabase

## Working with AI agents

Follow the documented setup and security requirements. No standalone AGENTS.md file was confirmed.
