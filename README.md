# PagePal

PagePal is a study companion for students who find it hard to stay focused when reading on their own, especially students with ADHD.

It is a work in progress. The plan: PagePal sits next to the PDF you are reading, uses your webcam to notice when you drift off or get stuck on a paragraph, and offers a short recap, a simpler explanation or a quick quiz at the right moment. Webcam video is processed in the browser and never leaves your laptop.

So far you can create an account, add PDFs to your library and read them, either as the PDF's own pages or as large plain text. PagePal remembers where you stopped in each PDF. In a study session, your buddy notices tab and app switches, idle time and scrolling back, and, if you turn the camera on, when you look away from the screen or leave it. If you also calibrate your eyes, it notices when they keep going back to the same paragraph. When it notices something, it offers a recap, a simpler explanation or a short quiz, with the reason why; say Yes and it writes one for you from the paragraphs you were reading. You can also type a question under Ask your buddy, and it answers from the pages on your screen. The buddy can read its answers and quiz questions aloud, and you can answer it by voice: speak a question, say "yes" or "not now" to an offer, or say A, B or C in a quiz. Every one of these also has a button. After End session, See your session summary shows a narrative of how it went, a filterable focus timeline, what the buddy did and when, and the parts you reread most; you can open a reread passage in the reader or download the summary as JSON or CSV. Past sessions are listed in your library.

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

Then open http://localhost:5173 and create an account.

The buddy's recaps, explanations, quizzes and answers to your questions are written by Groq, an online AI service, so they need a Groq API key. Without one, everything else works and the buddy stays quiet. To add a key:

1. Create a key at https://console.groq.com/keys.
2. Copy `.env.example` to `.env` in this folder and put the key after `GROQ_API_KEY=`.
3. Stop PagePal (Ctrl+C) and run `npm run dev` again. PagePal reads `.env` only when it starts; until there's a key, it says "Buddy answers are off" when it starts.

To talk to the buddy, PagePal needs a speech model on this laptop. Get it once with:

```sh
npm run get-voice-model
```

It downloads about 45 MB from Hugging Face into `vendor/whisper/` (git ignores it) and checks that the files are exactly the expected ones. Then reload the page: the Speak and Answer by voice buttons appear. Without it, everything else works and you type and click instead. Read aloud needs no setup, but it only uses voices installed on this laptop (Windows and macOS have some), so in a browser without one, the Read aloud button doesn't show.

`.env` stays on this laptop: git ignores it and the browser can't load it. In a user study, the participant number works well as the username.

Use `localhost` in the address. A page opened at `127.0.0.1` is sent on to `localhost`, because the browser treats the two as different sites: your camera answer, and the camera and microphone permissions, would be kept separately for each. PagePal only listens on 127.0.0.1, so other addresses can't connect, and any other host name that points there gets a 403 error.

On Node.js 22 you may see a warning that SQLite is experimental. You can ignore it.

## Running a demo

```sh
npm run build
npm start
```

`npm start` serves the built app at the same address, http://localhost:5173, without hot reload. If it says "Run npm run build first.", run `npm run build` and try again.

## Your data

Accounts, PDFs and reading positions are stored in `data/pagepal.db` in this folder. The server only listens on this laptop, so nothing else on the network can reach it.

The buddy is the one part of PagePal that sends anything off this laptop. To write a recap, an explanation or a quiz, PagePal sends Groq the text of the paragraphs it is about and their section titles. To answer a question you ask under Ask your buddy, it sends your question with the text of the pages on your screen and their section titles. Nothing is sent until you say Yes to an offer or press Ask. It sends nothing else: not your account, not the PDF file, not your session log, and nothing from the camera. Neither PagePal nor Groq keeps that text or Groq's answers by default, but Groq may keep its request logs for up to 30 days when it is fixing a problem with its service or looking into suspected abuse ([Groq: your data](https://console.groq.com/docs/your-data)). Without a Groq key, nothing is sent at all.

A study session (from Start session to End session) keeps a log in the same account: each change of state with its reason (for example "On another tab or app for 10 seconds"), what the buddy offered and why, your answer to each offer, your score on each quiz you finish, the time of each question you ask your buddy, and when you paused and resumed. It stays in your account on this laptop. It never includes the paragraphs of your PDF, your questions, the buddy's recaps, explanations, quiz questions or answers, or any video, picture or face measurement from the camera, though a reason can say that you turned away from the screen, were out of the camera's view or went back to the same part with your eyes, and a section's title can appear in the reason for a quiz offer.

A session's summary is worked out in the browser from that log, and from your PDF to show the start of the paragraphs you reread most. Nothing new is saved for it, and nothing is sent anywhere for it, not even to Groq.

Your voice stays in the browser. When you press Speak or Answer by voice, PagePal records from the microphone only until you stop talking, turns the recording into text in the browser with Whisper, a speech model that runs on this laptop, and then throws the recording away. The recording is never saved or sent anywhere, not even to the PagePal server on this laptop, and the microphone is switched off as soon as it stops. Only the words come out of it: a spoken question goes into the question box for you to check, and is sent to Groq like a typed one only when you press Ask; "yes", "not now" or a quiz answer works the buttons and is never sent. Read aloud uses only voices that run on this laptop; Chrome's online "Google" voices, which send the text to Google, are never used.

Settings are kept in this browser separately for each account. You can choose an on-device English read-aloud voice and its speed, and reset the reading and voice preferences. The summary downloads are created in the browser; CSV values are quoted and formula-like cells are neutralized before download. Neither action sends the session log or summary anywhere.

The camera is off unless you turn it on. The first time you start a session, PagePal asks whether to use it, and this browser remembers the answer for your account. Its video is processed in the browser to tell whether you are facing the screen, and is never recorded, saved or sent anywhere, not even to the PagePal server on this laptop. You can turn it on or off at any time under Studying with you, on the right of the reader.

Each time the camera starts, a camera check lets you calibrate your eyes: you look at 17 dots in turn, clicking each one (or pressing Space), then at three more while PagePal measures how far off its guesses are. If they're close enough to tell paragraphs apart, PagePal uses them to notice rereading; if not, it follows your head only for that session. The pictures of your eyes taken at the dots are used once, to fit a model of how your eyes look at the screen, and then dropped. That model stays in the browser's memory only, until the session ends, the camera is turned off or calibrated again, or the page is closed. It is never saved or sent anywhere, not even to the PagePal server on this laptop.

To start over, stop PagePal and delete the `data/` folder. That is also the only way back into an account whose password was forgotten; you can also just create a new account. After a user study, delete `data/` so that no participant's PDFs or reading positions stay on the laptop. Chrome also remembers each account's camera answer; to clear those, delete PagePal's site data in Chrome (Settings, Privacy and security, Site settings, View permissions and data stored across sites, then localhost). A new account is asked again anyway.

## Scripts

- `npm run dev` starts PagePal with hot reload, and restarts the server when a file in `server/` or `src/limits.ts` changes
- `npm start` runs the built app from `dist/`
- `npm run build` type-checks and builds the app into `dist/`
- `npm run lint` runs oxlint
- `npm test` runs the unit tests

## License

PagePal is free software, released under the GNU General Public License v3.0 or later. See [LICENSE](LICENSE).
