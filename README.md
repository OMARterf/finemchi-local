# Finemchi Local

**A Windows desktop app that waits for a Google Form to open, fills it from your saved profile in seconds, and leaves the final "Submit" click to you.**

Built for student exchange applications in Morocco, where forms open at a fixed time and you have to type the same fifteen fields, rank three countries and upload six documents under pressure. Finemchi does the typing; you stay in control.

🇫🇷 Documentation utilisateur complète en français : [README.fr.md](README.fr.md) · Every screen and message: [UI.md](UI.md)

<p align="center">
  <img src="renderer/sprites/remplissage.png" alt="Pixel-art character filling a form" width="160">
  <img src="renderer/sprites/questions.png" alt="Pixel-art character asking a question" width="160">
  <img src="renderer/sprites/pret.png" alt="Pixel-art character ready to submit" width="160">
</p>

## What it does

1. **Schedule.** Paste a Google Forms link and its opening time. Finemchi opens it 20 s early and reloads it (every 3 s, then every second) until the form opens.
2. **Fill.** Each page is filled from your profile: text fields, dropdowns, ranked choice grids, multi-section forms and file uploads (PDF or image, whichever the question accepts).
3. **Ask.** Questions it cannot answer show up together in the app as cards. Answer them, optionally save the answer to your profile for next time.
4. **Hand over.** On the last page it stops. You review the form in Chrome and click **Submit** yourself.

Everything runs on your PC. No account, no server, no telemetry.

## Highlights

- **Label matching without AI.** Questions are matched to profile fields after stripping accents, punctuation and phrasing ("Quel est votre…"), with a synonym table (`Mail`, `Gmail`, `Courriel` → email; `GSM`, `WhatsApp`, `Numéro (+212)` → phone). "Last name First name" style questions are composed in the order the label asks for. Ambiguous questions are deliberately asked instead of guessed.
- **Three fill modes.** *Manual* (no AI), *Assisted* (the AI pre-fills the remaining cards, you validate) and *AI* (the AI fills what it can, only required unanswered questions are asked). Providers: DeepSeek or Cerebras. The API key is encrypted by Windows and checked with a tiny call *before* the form opens, not when it is too late.
- **Self-repair.** If Google rejects an answer (say, a phone number in the wrong format), the AI proposes a corrected value and the page is retried.
- **Smart destinations.** Up to three ranked countries with bilateral/unilateral type, plus preferred regions as a fallback when a country is missing from the form.
- **Real Chrome, not a bot browser.** The app launches the installed Chrome with its own profile and connects to it through the DevTools protocol, so Google sign-in works and the session persists.
- **Safety first.** The app never clicks Submit. It keeps a record of processed links to avoid duplicate submissions.

## Tech stack

| Layer | Choice |
| --- | --- |
| Desktop shell | Electron 45, NSIS installer via electron-builder |
| Browser automation | Puppeteer driving the user's installed Chrome |
| AI | DeepSeek / Cerebras chat APIs, one batched request per page |
| UI | Vanilla HTML/CSS/JS, hand-made pixel-art sprites |
| Tests | `node:test` + Puppeteer against simulated Google Forms pages |

## Architecture

```
renderer/ (UI)  ──preload.cjs──▶  main.js (Electron main process)
                                      │
                                      ▼
                                  runtime.js   schedule, reload loop, question queue, Chrome lifecycle
                                   │      │
                                   ▼      ▼
                             forms.js    form-ai.js
                   (read & fill pages)   (AI suggestions & repairs)
                         │
     label-match.js · exchange-fields.js · ranked-destinations.js · regions.js · documents.js
```

## Getting started

Requirements: Windows 10/11 x64, Node.js 22.12+, Google Chrome.

```powershell
npm.cmd ci
npm.cmd start
```

Run the tests (Chrome must be installed):

```powershell
npm.cmd test
```

Build the installer to `dist/Finemchi-Local-Setup-<version>.exe`:

```powershell
npm.cmd run pack
```

Try the fill engine on a real form without the app (it never submits):

```powershell
node outils/moteur-labo.mjs <form link> --vider --tours 3
```

## Responsible use

This tool saves you typing; it does not submit for you, and it is not meant to flood a form or bypass its rules. Always review the answers in Chrome before submitting, and check the organiser's rules about automated tools. Test with a dummy form first.

## Known limitations

- The "Other" option of a choice question is not filled; complete it in Chrome.
- One form is tracked at a time.
- Windows only.

## License

[MIT](LICENSE)
