# Traffic Demo Starbug

A small Three.js and Vite demo that uses toll plazas as a metaphor for instruction issue:

- Left plaza: VLIW parallel issue
- Right plaza: standard single-issue execution

The scene is a static overview with live counters at the bottom of the screen.

## Requirements

- Node.js 20 or newer is recommended
- `npm`

## Setup

From the project root:

```bash
cd /Users/leomarek/ZedProjects/TrafficDemoStarbug
npm install
```

## Run In Development

Start the Vite dev server:

```bash
npm run dev
```

Open the local URL that Vite prints in the terminal, usually:

```text
http://localhost:5173
```

## Production Build

Create a production bundle:

```bash
npm run build
```

Preview the built output locally:

```bash
npm run preview
```

## Project Notes

- The demo uses `three` for rendering and `vite` for development/build tooling.
- The UI loads web fonts from Google Fonts, so an internet connection helps the page match the intended styling.
- If you want to change the simulation or labels, start with [`src/main.ts`](./src/main.ts) and [`src/game.ts`](./src/game.ts).
