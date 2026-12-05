# PagePal

PagePal is a study companion for students who find it hard to stay focused when reading on their own, especially students with ADHD.

It is a work in progress. The plan: PagePal sits next to the PDF you are reading, uses your webcam to notice when you drift off or get stuck on a paragraph, and offers a short recap, a simpler explanation or a quick quiz at the right moment. Webcam video is processed in the browser and never leaves your laptop.

So far you can create an account, add PDFs to your library and read them, either as the PDF's own pages or as large plain text. PagePal remembers where you stopped in each PDF. In a study session, your buddy notices tab and app switches, idle time and scrolling back, and, if you turn the camera on, when you look away from the screen or leave it. If you also calibrate your eyes, it notices when they keep going back to the same paragraph.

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

A study session (from Start session to End session) keeps a log in the same account: each change of state with its reason (for example "On another tab or app for 10 seconds"), what the buddy offered and why, your answer to each offer, and when you paused and resumed. It stays in your account on this laptop. It never includes the paragraphs of your PDF or any video, picture or face measurement from the camera, though a reason can say that you turned away from the screen, were out of the camera's view or went back to the same part with your eyes, and a section's title can appear in the reason for a quiz offer.

The camera is off unless you turn it on. The first time you start a session, PagePal asks whether to use it, and this browser remembers the answer for your account. Its video is processed in the browser to tell whether you are facing the screen, and is never recorded, saved or sent anywhere, not even to the PagePal server on this laptop. You can turn it on or off at any time under Studying with you, on the right of the reader.

Each time the camera starts, a camera check lets you calibrate your eyes: you look at nine dots in turn, then at three more while PagePal measures how far off its guesses are. If they're close enough to tell paragraphs apart, PagePal uses them to notice rereading; if not, it follows your head only for that session. The calibration stays in the browser's memory only, until the session ends, the camera is turned off or the page is closed. WebGazer is told not to save it.

To start over, stop PagePal and delete the `data/` folder. That is also the only way back into an account whose password was forgotten; you can also just create a new account. After a user study, delete `data/` so that no participant's PDFs or reading positions stay on the laptop. Chrome also remembers each account's camera answer; to clear those, delete PagePal's site data in Chrome (Settings, Privacy and security, Site settings, View permissions and data stored across sites, then localhost). A new account is asked again anyway.

## Scripts

- `npm run dev` starts PagePal with hot reload, and restarts the server when a file in `server/` or `src/limits.ts` changes
- `npm start` runs the built app from `dist/`
- `npm run build` type-checks and builds the app into `dist/`
- `npm run lint` runs oxlint
- `npm test` runs the unit tests

## License

PagePal is free software, released under the GNU General Public License v3.0 or later. See [LICENSE](LICENSE).
