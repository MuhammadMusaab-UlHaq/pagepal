# PagePal

PagePal is a study companion for students who find it hard to stay focused when reading on their own, especially students with ADHD.

It is a work in progress. The plan: PagePal sits next to the PDF you are reading, uses your webcam to notice when you drift off or get stuck on a paragraph, and offers a short recap, a simpler explanation or a quick quiz at the right moment. Webcam video is processed in the browser and never leaves your laptop.

So far you can create an account, add PDFs to your library and read them, either as the PDF's own pages or as large plain text. PagePal remembers where you stopped in each PDF. The webcam isn't used yet.

Course project for Human-Computer Interaction (CS-337).

## Requirements

- Node.js 22 (22.18 or later), 24, or 26 or later. Node.js 23 and 25 aren't supported.
- A current version of Chrome on a laptop or desktop
- A webcam

## Getting started

```sh
npm install
npm run dev
```

Then open http://localhost:5173 and create an account. In a user study, the participant number works well as the username.

Use `localhost` in the address. A page opened at `127.0.0.1` is sent on to `localhost`, because WebGazer, the face tracker the camera uses, shows a warning each time the camera starts anywhere else. PagePal only listens on 127.0.0.1, so other addresses can't connect, and any other host name that points there gets a 403 error.

On Node.js 22 you may see a warning that SQLite is experimental. You can ignore it.

## Running a demo

```sh
npm run build
npm start
```

`npm start` serves the built app at the same address, http://localhost:5173, without hot reload. If it says "Run npm run build first.", run `npm run build` and try again.

## Your data

Accounts, PDFs and reading positions are stored in `data/pagepal.db` in this folder. The server only listens on this laptop, so nothing else on the network can reach it.

A study session (from Start session to End session) keeps a log in the same account: each change of state with its reason (for example "On another tab or app for 10 seconds"), what the buddy offered and why, your answer to each offer, and when you paused and resumed. It stays in your account on this laptop. It never includes the paragraphs of your PDF or anything from the camera, though a section's title can appear in the reason for a quiz offer.

To start over, stop PagePal and delete the `data/` folder. That is also the only way back into an account whose password was forgotten; you can also just create a new account. After a user study, delete `data/` so that no participant's PDFs or reading positions stay on the laptop.

## Scripts

- `npm run dev` starts PagePal with hot reload, and restarts the server when a file in `server/` or `src/limits.ts` changes
- `npm start` runs the built app from `dist/`
- `npm run build` type-checks and builds the app into `dist/`
- `npm run lint` runs oxlint
- `npm test` runs the unit tests

## License

PagePal is free software, released under the GNU General Public License v3.0 or later. See [LICENSE](LICENSE).
