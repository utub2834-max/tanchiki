# Tank Royale (3D Top-Down Battle Royale)

Online 3D top-down tank battle royale:
- multiplayer via `Socket.IO`
- local mode with AI bots
- shrinking safe zone
- zone damage
- bullets, damage, kills, winner announcement
- start menu with modes: `Multiplayer`, `Play With Bots`, `Exit`

## Quick start

```bash
npm install
npm start
```

Open in browser:

`http://localhost:3000`

For multiplayer test, open 2-3 browser tabs.

## Controls

- `W A S D` move
- Mouse aim turret
- `Space` or left mouse shoot
- `Esc` back to menu

## Free server recommendation

Simple free option: **Render (Free Web Service)**.

Deployment:
1. Push this project to GitHub.
2. Create a `Web Service` on Render from your repo.
3. Build Command: `npm install`
4. Start Command: `npm start`
5. Share the generated Render URL with friends.

Alternatives:
1. **Railway** (often gives trial/free credits).
2. **Fly.io** (powerful, but setup is more advanced).
3. **Koyeb** (free tier availability depends on region).

## Notes

This is a solid base version. Typical production upgrades:
- anti-cheat and stricter server validation
- interpolation/extrapolation for smoother networking
- matchmaking, rooms, persistent stats
- render optimization and dedicated authoritative servers
