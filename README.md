# QuizArena

A free, real-time classroom quiz game. The teacher hosts on the projector, students join on their phones with a 6-digit PIN, answer timed questions, and see a live leaderboard and podium.

- No database, no accounts, no paid services.
- Quizzes are created in the browser and saved in the teacher's browser (export/import as a file).
- Built with Node.js, Express and Socket.IO. The website is plain HTML, CSS and JavaScript.

---

## Part 1. Try it on your own computer (5 minutes)

1. Install **Node.js** (the LTS version) from https://nodejs.org
2. Open a terminal in this folder and run:
   ```
   npm install
   npm start
   ```
3. Open http://localhost:3000
4. Click **Host a quiz**, then **Host** next to the sample quiz. A PIN appears.
5. Open http://localhost:3000 in a second browser window (or on your phone, on the same Wi-Fi, using your computer's IP address), enter the PIN and a nickname.
6. Click **Start game** on the host screen.

To check everything works automatically, run `npm test`. It plays a full game with simulated players.

---

## Part 2. Put it online for free (Render.com)

You need two free accounts: **GitHub** (to store the code) and **Render** (to run it). No credit card is needed for Render's free web service.

### Step 1. Put the code on GitHub

1. Unzip `quizarena.zip` on your computer.
2. Go to https://github.com and sign up or log in.
3. Click **+** (top right), then **New repository**.
4. Name it `quizarena`, keep it **Public** (or Private, both work), and click **Create repository**.
5. On the next page click the link **uploading an existing file**.
6. Open the unzipped folder, select **all the files and folders inside it** (`public`, `test`, `server.js`, `package.json`, ...) and drag them into the GitHub page.
   - Drag the **contents** of the folder, not the folder itself. `package.json` must be at the top level of the repository.
   - Do not upload `node_modules` if you have one.
7. Click **Commit changes**.

Using Git on the command line instead? Run these inside the folder:
```
git init
git add .
git commit -m "QuizArena"
git branch -M main
git remote add origin https://github.com/YOUR-NAME/quizarena.git
git push -u origin main
```

### Step 2. Create the web service on Render

1. Go to https://render.com and sign up with your GitHub account.
2. Click **New +**, then **Web Service**.
3. Choose **Build and deploy from a Git repository**, connect GitHub if asked, and select your `quizarena` repository.
4. Fill in the settings:

   | Setting | Value |
   |---|---|
   | Name | `quizarena` (or anything; it becomes part of your web address) |
   | Region | The one closest to your students |
   | Branch | `main` |
   | Runtime / Language | `Node` |
   | Build Command | `npm install` |
   | Start Command | `npm start` |
   | Instance Type | **Free** |

5. Click **Create Web Service** (or **Deploy**). Wait 2 to 4 minutes. When the log says `QuizArena running on ...` and the status shows **Live**, it is ready.
6. Your address is shown at the top, like `https://quizarena-abcd.onrender.com`.

Shortcut: the file `render.yaml` in this folder holds these settings. In Render you can choose **New + > Blueprint**, pick the repository, and click Apply.

### Step 3. Use it in class

1. Open your Render address, click **Host a quiz**, create or choose a quiz, and click **Host**.
2. Project the screen. Students open the same address on their phones and type the PIN.
3. After the game, click **Download results (CSV)** to get scores for your gradebook.

Updating the app later: change a file on GitHub (pencil icon, then Commit). Render redeploys automatically.

---

## Things to know about the free plan

- **It sleeps.** After 15 minutes without traffic the free service goes to sleep, and the next visit takes about one minute to wake it. **Open your site a few minutes before class** so it is awake. A game in progress keeps it awake.
- **Games live in memory.** If the service restarts, running games end. Finished results are not stored, so download the CSV at the end.
- **Quizzes are saved in your browser.** Use **Export** to keep a backup file and **Import quiz file** to load it on another computer. Quiz file format: see `sample-quiz.json`.
- **Free hours.** Render gives 750 free instance hours per month, which is plenty for class use. Check Render's current free-plan page, as limits can change.
- **Size.** Tested for a classroom (up to 100 players per game). Free plans have limited CPU, so keep to one class per game.

## Troubleshooting

| Problem | Fix |
|---|---|
| Page shows "Service waking up" | Wait about a minute, it will load. |
| Build fails: "package.json not found" | Files were uploaded inside an extra folder. Move them to the top level of the repository. |
| "No game with that PIN" | The PIN is wrong, or the service restarted. Host a new game. |
| Students cannot join after the game started | By design. Rejoining works only for players who were already in (same device, same browser tab). |
| Students on school Wi-Fi cannot connect | Some networks block WebSockets. Try mobile data to confirm, then ask IT to allow your Render address. |

## What is in this folder

```
quizarena/
  server.js          Game server: PINs, rooms, timers, scoring (Socket.IO)
  package.json       Dependencies and start command
  render.yaml        Optional one-click settings for Render
  sample-quiz.json   Example of the import/export file format
  public/
    index.html       The single web page
    style.css        All colours and layout (change the :root colours to re-theme)
    app.js           Screens: join, quiz editor, host, player
  test/smoke.js      Automatic full-game test (npm test)
```

## How the scoring works

A correct answer earns 1000 points if instant, falling to 500 at the last second. Each correct answer in a row adds a streak bonus of +100 (up to +500). Wrong or missing answers score 0. The server checks every answer and the correct answer is never sent to students before the reveal.

## Ideas for students to extend

Teacher login and a database (PostgreSQL) to store quizzes online, question images, True/False questions, team mode, power-ups, sound effects, a QR code for joining, and a results history page.
