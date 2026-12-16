# MiniBoard
Single-user Trello-like board: stacks, cards, drag/reorder, rich card notes, pasted/dropped images, mobile layout, SQLite persistence.

## Local
npm install
npm start
Open http://localhost:3000

## Fly.io
1. Install/login to flyctl.
2. In this directory: `fly launch --no-deploy` (choose a unique app name; no database needed).
3. Ensure fly.toml contains the `/data` mount shown in fly.toml.example.
4. Create storage in the same region: `fly volumes create miniboard_data -r dfw -s 1`
5. `fly deploy`

Data and uploaded images live on `/data`. Keep one Machine because SQLite + a Fly Volume is local to that Machine.

## Card gestures
- Tap/click to open a card.
- Press and hold briefly (about 360 ms) to lift, then drag and release to move.
  Escape cancels a lift. Hold near a board edge to scroll toward another stack.
- Swipe right quickly to archive (Done), or left to delete after confirmation.
  A short swipe returns the card without taking action.
- On touch screens, slide vertically on a card before the hold to scroll the page.
  To scroll horizontally without acting on a card, swipe on the board background
  or stack header away from its grab handle.
- Stacks can be moved using their grab handles.

When upgrading, retain the existing `data/` directory and your deployment config.
