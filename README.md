<p align="center">
  <img src="docs/logo.png" alt="Finemchi logo" width="96">
</p>

<h1 align="center">Finemchi Local</h1>

<p align="center">
  Waits for a Google Form to open, fills it in from your profile, and lets you click Submit.<br>
  Windows · Electron · Puppeteer
</p>

<p align="center">
  <a href="https://github.com/OMARterf/finemchi-local/releases/latest/download/Finemchi-Local-Setup-0.2.0.exe"><b>⬇ Download for Windows (.exe, 115 MB)</b></a><br>
  <sub>Windows 10/11 x64 · needs Google Chrome · unsigned, so SmartScreen may warn: click "More info" then "Run anyway"</sub>
</p>

<p align="center">
  <img src="docs/screenshots/questions.png" alt="Finemchi asking a question the form had and the profile could not answer" width="820">
</p>

## Why I built this

Medical students in Morocco apply for summer exchanges through Google Forms that open at a set time. Places go in a few minutes, and each form asks for the same things: name, faculty, local committee, three countries in order, six PDFs. Typing all of that by hand at 14:00 with your hands shaking isn't great.

So I wrote an app that does the typing. You paste the link and the opening time, it waits, reloads the page until the form opens, and fills in everything it knows. When it hits a question it can't answer, it asks you in its own window. On the last page it stops, and you check the answers in Chrome and press **Envoyer** yourself. It never submits on its own, on purpose.

Everything stays on your PC: no account, no server.

The interface is in French, since that's who it was made for.

## How it works

| Waiting for the form to open | Ready for you to submit |
| --- | --- |
| ![Reloading screen](docs/screenshots/reloading.png) | ![Ready screen](docs/screenshots/ready.png) |

- **Matching questions to the profile.** Google Forms labels are never the same twice: "Mail", "Gmail", "Courriel", "Adresse e-mail"... Labels are normalized (accents, punctuation, "Quel est votre...") and checked against a synonym table. If a label is ambiguous, like "Numéro" alone, the app asks instead of guessing.
- **Countries and documents.** Up to three ranked destinations, with preferred regions as a fallback when a country isn't offered. Files are dropped into Google's upload dialog, as a PDF or an image depending on what the question accepts.
- **Optional AI.** In assisted mode, DeepSeek or Cerebras suggests answers for the leftover questions and you confirm each one. If Google rejects a value (a phone number in the wrong format, say), it proposes a fix and the page is retried. The API key is tested before the form opens, so you don't find out it's expired at 14:00.
- **Your real Chrome.** The app starts the installed Chrome with its own profile and drives it over the DevTools protocol. Google sign-in works normally, and the session survives restarts.

## Code layout

```
renderer/          UI (plain HTML/CSS/JS, pixel-art sprites)
main.js            Electron main process
runtime.js         scheduling, reload loop, question queue, Chrome lifecycle
forms.js           reads and fills Google Forms pages
form-ai.js         AI suggestions and repairs
label-match.js     label normalization and synonyms
test/              node:test + Puppeteer against fake Google Forms pages
```

## Running it

You need Windows 10/11, Node.js 22.12+ and Google Chrome.

```powershell
npm.cmd ci
npm.cmd start
```

Tests (they open Chrome on simulated forms):

```powershell
npm.cmd test
```

Windows installer, written to `dist/`:

```powershell
npm.cmd run pack
```

## Please use it fairly

It saves you typing; it doesn't give anyone an unfair shortcut. It won't submit for you or send a form twice. Read what it filled in before you press Envoyer, and check whether the organisers allow tools like this.

## Limits

- Windows only, one form at a time.
- The "Other" option of a choice question isn't filled; do that one in Chrome.

## License

[MIT](LICENSE)
