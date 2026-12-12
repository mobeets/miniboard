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
