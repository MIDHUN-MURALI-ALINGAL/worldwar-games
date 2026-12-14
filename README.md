# World Wars: Nations at War
Real-time multiplayer strategy game on a real world map (Node.js + Socket.IO).

## Play
1. One player clicks **Create Room** and gets a 10-digit password.
2. Others click **Join Room** and enter it.
3. Everyone picks a nation (changeable any time). Host presses **Start**.
4. Build ships, tanks, jets, factories; research immunity; ally, send aid, attack.
5. Create **Addons** (custom weapon / economy / defense) from the lobby or in-game.

## Run locally
    npm install && npm start    # http://localhost:3000

## Deploy: GitHub then Render (free)
1. Create a GitHub repo, upload all files from this folder (keep `package.json` at the top level).
2. On render.com: New + > Web Service > connect the repo.
3. Runtime Node, Build `npm install`, Start `npm start`, Instance Type **Free**. (render.yaml does this automatically via Blueprint.)
4. Open the Render URL. Free tier sleeps after idle, so the first load takes ~50s; rooms reset when it restarts.
