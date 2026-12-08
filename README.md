# Questline

A personal planner that scores your days and keeps your win streak. It runs on your phone, works offline after the first visit, and costs nothing: no account, no server, no API key.

## Put it on your phone

You need a free GitHub account. You can do all of this in Chrome on the phone or on a computer.

1. Unzip `questline.zip`. On Android, open it in the Files app and tap **Extract**.
2. On github.com, tap **+**, then **New repository**. Name it `planner`, choose **Public**, and create it.
3. On the new repository's page, tap **uploading an existing file**, choose every file from the unzipped folder, and tap **Commit changes**. Keep the files together at the top level, not inside a folder.
4. Open the repository's **Settings**, then **Pages**. Under **Build and deployment**, set the source to **Deploy from a branch**, pick the **main** branch and **/ (root)**, and tap **Save**. On a phone, Settings may be inside the dropdown menu under the repository's name.
5. Wait a few minutes (GitHub says up to 10), then open `https://YOUR-USERNAME.github.io/planner/` in Chrome.
6. Open Chrome's **⋮** menu, tap **Add to Home screen**, then **Install**.

Open it once from the Home Screen while you're online. After that it works without a connection. Settings, under "On your phone", tells you when it is ready for offline use.

The repository is public, so anyone can see the app's code. Your tasks, notes and scores are never uploaded: they stay in the browser storage on your phone.

### Updating from version 1 or 2

Upload all the new files to the same repository and commit. Next time you open the app online, Today shows **New version ready**. Tap it. Your tasks and entries stay, and your streak and average are worked out from the history you already have.

Version 3 has no tokens or rewards. Any rewards you made are no longer shown, but they stay in your data and your backups.

You can delete these files from the repository if they're there, because version 3 doesn't use them: `sprites.js`, `font-display.woff2`, `font-body.woff2`, `FONT-LICENSES.txt`.

## Keep your progress safe

Clearing Chrome's site data, or losing the phone, erases your progress. In **Settings**, tap **Save backup file** now and then and keep a copy off the phone.

To switch phones: save a backup on the old one, open your Questline address on the new one, then go to **Settings** and **Choose a backup file**.

Don't upload backup files to the repository. They contain your personal entries.

## The rules

| What | Rule |
| --- | --- |
| Done | 10 XP, full credit in the weekly score |
| Partly done | 5 XP, half credit |
| Missed | 0 XP, zero credit |
| Unlogged | Zero credit once the day is over. You can fill it in later |
| Excused, days off, paused days | Left out of the score |
| Level | You start at level 1 and gain one every 100 XP |
| Week | Monday to Sunday. Score = credit ÷ sessions that count |
| Winning day | You finish everything due that day |
| Win streak | Winning days in a row. Days with nothing to score don't add to it or break it. An unlogged day breaks it until you fill it in |
| Winning week | 85% or higher |
| Average | Every session from the last 8 weeks, scored the same way as a week. This is the circle on Today |
| Below 60% | 1 makeup the next week, for a task you marked Missed. At most one a week, never part of the score. It earns XP |

You can change the numbers in Settings. Changes count from the current week, and finished weeks keep the rules they were scored with.

Details worth knowing:

- XP, levels, streaks and scores are recounted from your entries each time. Correcting an entry corrects everything, and nothing can be counted twice.
- The app's colour follows your average: red under 60%, orange from 60%, yellow from 70%, green from 85%, deep green from 95%. It is blue until you have a score. In Review, the colour is that week's. If you change the winning week or makeup lines in Settings, the colours move with them.
- You can move a session until its day is over. After that, log it or excuse it.
- If you correct last week to 60% or more, its makeup disappears, unless you already logged it.
- A suggestion needs the same reason 3 times on one task within 4 weeks. Nothing changes until you accept it, and past days keep their old plan.
- In Review, the dotted line shows where this week's score goes if you finish everything left.
- If your phone is set to remove or reduce animations, the app stays still too.
- The app can't send reminders, because that would need a server. Set a phone alarm if you want one.

## Files

| File | What it does |
| --- | --- |
| `index.html`, `styles.css`, `app.js` | The screens |
| `engine.js` | All the rules: dates, scores, XP, streaks, makeups, suggestions, backup |
| `icons.js` | The icons and status marks |
| `sw.js`, `manifest.webmanifest`, `icon-192.png`, `icon-512.png` | Offline use and installing |
| `font.woff2`, `LICENSES.txt` | The font, and the licences for the font and icons |
| `tests.js` | Checks for the rules. Run `node tests.js`. The app doesn't need it |

There is nothing to build. To change the app, edit a file, change `VERSION` in `sw.js`, and upload both. The app then offers the update on Today.
