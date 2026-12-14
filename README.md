# Bag check (local server)

Runs the bag check app on one computer so every iPad on the same wifi shares the same list of bags.
The app is built with React and shadcn/ui components. It is already built in `public/`, so you only need Node to run it.

## Start it
1. Install Node.js 18 or newer (nodejs.org).
2. In this folder run: `node server.js`
3. It prints an address like `http://192.168.1.25:8080`. Open that in Safari on each iPad.
4. On each iPad: Share button, then "Add to Home Screen", so it opens like an app.

## Notes
- Bags are saved in `data.json` next to the server, so a restart keeps them.
- Every iPad updates live when any iPad saves or picks up a bag.
- The computer and the iPads must be on the same network. Some guest wifi networks block devices from seeing each other; use the staff network.
- Change the port with `PORT=3000 node server.js`.

## Changing the app
The source is in `source/` (Vite + React + Tailwind + shadcn/ui).
1. `cd source && npm install`
2. `npm run dev` for a live preview (start `node server.js` too, so the preview has data).
3. `npm run build`. It writes straight into `public/`, and the running server picks it up (just refresh the iPads).
