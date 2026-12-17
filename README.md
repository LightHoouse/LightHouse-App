<p align="center"><img src="src/ui/logo.png" alt="Lighthouse - guide cursor for computer labs" width="600"></p>

# Lighthouse Desktop

A small lab companion that turns an assistant's demonstration into guidance on a student's own screen.

[Download the latest release](https://github.com/LightHoouse/LightHouse-App/releases/latest) · [Backend](https://github.com/LightHoouse/LightHosue-Backend) · [AI service](https://github.com/LightHoouse/LightHouse-AI)

## See it in action

These screenshots show the **v0.3.45 source build** with fictional classroom data. The latest published installer may look different.

| Join a group | Create a group |
| --- | --- |
| ![Join a group](docs/screenshots/01-welcome.png) | ![Create a group](docs/screenshots/02-create-group.png) |

### Follow a lesson

The student checks the next step in the status island. The assistant can see who needs help without leaving the demonstration.

| Student island | Assistant island |
| --- | --- |
| ![Student following the login page lesson](docs/screenshots/12-student-island.png) | ![Assistant monitoring the class](docs/screenshots/14-assistant-island.png) |

| Class overview | Progress map |
| --- | --- |
| ![Progress and bottlenecks by part](docs/screenshots/03-classroom.png) | ![Progress by student and lesson part](docs/screenshots/13-progress-map.png) |

| Assistant controls and Exam Lock | Student question history |
| --- | --- |
| ![Assistant controls](docs/screenshots/11-assistant-room.png) | ![Question and answer details](docs/screenshots/04-question-detail.png) |

### Chat beside the cursor

A student asks about aligning the fields on a login page. The chat renderer displays a scripted example answer.

<img src="docs/screenshots/09-chat-question.png" alt="Typing a question beside the cursor" width="192">

<img src="docs/screenshots/10-chat-answer.png" alt="Example answer beside the cursor" width="344">

### Use a saved recording

Choose **Import from file** or open a recording from the library, then select **Use in this class**. Going back cancels the import. Deleting a local file keeps copies already added to a class.

| Recording library | Recording details |
| --- | --- |
| ![Saved recordings](docs/screenshots/06-recordings.png) | ![Review a recording before importing](docs/screenshots/08-recording-detail.png) |

### Customize the desktop

| Cursor settings | Keyboard shortcuts |
| --- | --- |
| ![Cursor settings](docs/screenshots/05-settings-cursor.png) | ![Keyboard shortcuts](docs/screenshots/07-shortcuts.png) |

To refresh these screenshots, run `npm run build` followed by `node scripts/capture-readme.mjs` with Playwright Chromium installed.

**Platforms:** Windows x64 uses the `.exe` installer. macOS packaging is disabled until native recording and encrypted storage are ported and tested. iOS/iPadOS requires a separate client; no iOS installer is available.

## Use it

1. **Assistant:** enter your name, create a group, and share its code.
2. Click **Record** on the floating toolbar, then demonstrate across your applications.
3. Use **Pause / Resume** as needed, then **Stop** to end the session. Steps sync automatically, without per-step save dialogs. No manual step notes are needed.
4. **Student:** join with your name and the group code. Lighthouse stays beside your cursor.
5. Press **Alt+L** to open a small purple input beside your mouse. It grows with the text; **Enter** sends and **Escape** closes. Answers stream into a compact card after you ask. Ask a question; Lighthouse uses the active application and the latest group recording to point at a matching control with the blue companion. You perform the action yourself.

No MQTT, database, or AI credentials are needed in the installer. HTTPS connects to `lighthouse-be.yanzz.dev`; the backend owns group membership and AI access. Student questions and visible control names are sent to the service. Typed contents and password fields are not recorded. Membership and pending recordings are encrypted locally with a durable Windows DPAPI-protected profile key. Groups expire after seven days.

## What works

- Create/join groups with assistant and student roles; assistants can disable questions for assessments.
- Native Windows UI Automation recording of accessible targets, mouse clicks, typing events without text, and scroll events.
- Sequential guidance and AI selection from the group's recorded steps.
- Live target resolution by AutomationId or control type/name, including relocated windows.
- Explicit failure for ambiguous or missing targets; the click-through companion never takes control of input.
- Source and packaged two-client E2E tests against a real MongoDB test instance and a separate native Windows target.

This is a Windows-first prototype. Custom-drawn controls, elevated apps, complex menus, and browser DOM locators are not covered. The app does not execute actions or infer overall task completion. After a target click it compares observed UI changes where evidence exists; otherwise the result is unverifiable. Pending recordings survive process restarts and resume paused. A pending Stop is retried after uploads finish. Installers are unsigned.

## Development

Requires Windows x64, Node.js 22+, and the .NET Framework 4.x compiler/UI Automation assemblies included with supported Windows installations.

```powershell
npm ci
npm run dev
```

The build compiles `native/Bridge.cs` into a helper shipped alongside Electron. The UI runs in a sandboxed renderer; API credentials and native process control stay in the main process.

Optional process configuration: `LIGHTHOUSE_BACKEND_URL` selects an HTTPS backend (localhost HTTP is allowed for development). `LIGHTHOUSE_PROFILE_DIR` gives a separate encrypted membership profile, useful for testing two clients on one machine.

## Verification

Clone the backend beside this repo, install its dependencies, and build it first. Tests start an isolated MongoDB instance and backend; they never need production credentials.

```powershell
npm --prefix ../backend ci
npm --prefix ../backend run build
npm test
npm run package
$env:LIGHTHOUSE_TEST_EXE = "$pwd/release/win-unpacked/Lighthouse.exe"
npx playwright test
```

Set `LIGHTHOUSE_E2E_BACKEND_DIR` if the backend checkout is elsewhere. `LIGHTHOUSE_E2E_URL` explicitly selects a deployed backend for a live AI E2E trial. The test creates and closes its own group. Native input tests temporarily use the desktop, so avoid interacting during the test.

### Drawing workflows on Windows

Build both repositories and use a fresh PowerShell session in the app directory with the local test backend. The project suite runs 50 Figma designs and 50 Paint drawings in batches of five. Each project has at least 20 actions. To rerun one batch, use a filter such as `-g "Drawing projects Paint 81-85"`.

```powershell
$env:LIGHTHOUSE_PROJECT_E2E = '1'
npx playwright test -g "Drawing projects" --output=test-results/projects
```

Two Electron clients import a generated recording, request local guidance, and check the action order, geometry, per-step acknowledgements and final instructor dashboard. The student uses a simulated Windows accessibility bridge with a shorter delay between actions. The suite verifies typing events only. It does not exercise live AI, screen recording or the editors themselves. Each batch writes its results to `projects.json` in the output directory.

For a separate desktop check, use a blank, disposable **Untitled** Figma page in Edge with Rectangle in the toolbar, or a blank maximized **Untitled - Paint** canvas. Run the corresponding command below. These tests move the mouse and leave a drawing in the editor. Figma may sync changes to the file. If multiple windows match, set `LIGHTHOUSE_DRAWING_HANDLE` to the decimal handle of the intended window from `native/bin/LighthouseBridge.exe windows`. The test checks that the drawing region starts blank, verifies the student progress and measures pixel changes in each shape's region. It writes the counts to `drawing.json`.

```powershell
$env:LIGHTHOUSE_LIVE_DRAWING = '1'
npx playwright test -g "Live drawing Figma" --output=test-results/live-figma
npx playwright test -g "Live drawing Paint" --output=test-results/live-paint
```

### 200-project production exercise

The original 100 projects and 100 more designs are defined in `scripts/extended-projects.mjs`. After a build, run `node --test scripts/drawing-workflows.test.mjs` for a local check. It sends no requests and does not control the desktop.

The production exercise is opt-in. It creates a real, temporary Lighthouse classroom, sends example recordings and a question per project to the production service, and consumes AI capacity. The student requests the first step, verifies the response source and step ID, then uses the ordered recording returned by the service. Desktop input comes from the Windows test worker. The worker checks visual changes and stores cropped canvas screenshots locally. The API client sends the completed step IDs via `/v1/follow` and checks them via `/v1/classroom`. This covers API and editor integration. It does not check Electron's automatic input detection, its chat UI or a second physical machine.

Use a fresh directory for each exercise. Run the API process in one terminal and the Windows worker in another. The worker moves the pointer, types test labels and clears its previous test drawing between projects. Use only a new, blank Paint document and a dedicated blank Figma page in an Untitled file in Edge. The Figma page may sync. These scripts are calibrated for a 1760 × 990 desktop, English tool names, a maximized Paint canvas, and the Edge window bounds in `desktop-drawings.py`. Readjust the geometry and check controls before using a different layout. The worker needs Python with pywin32, Pillow and NumPy. Run only one worker at a time. Switch to the editor before starting it. Obtain handles from `native/bin/LighthouseBridge.exe windows`.

```powershell
node scripts/production-drawings.mjs ../demo/live-200 --production
# In a second terminal, with the intended window handle set in each variable
py -X utf8 scripts/desktop-drawings.py ../demo/live-200 Paint $paintHandle --drive
py -X utf8 scripts/desktop-drawings.py ../demo/live-200 Figma $figmaHandle --drive
```

Creating a file named `PAUSE` inside the run directory stops the desktop worker before more input. Creating `STOP` ends the API process after the current requests and closes the classroom. The API process also closes the classroom after all confirmations. Wait for the close message. Credentials stay in process memory. To resume the desktop worker with the same running API process, remove the pause flag and start on a clean test canvas. Inspect any incomplete drawing first.

```powershell
py scripts/audit-drawings.py ../demo/live-200
node scripts/production-report.mjs ../demo/live-200
```

The report includes only projects that pass the audit. Check the summary against 200 and inspect any shapes in `review.json`. The audit checks unique screenshots, step counts, the selected AI step, sampled Paint outlines, Figma fills, line contrast and label regions. Text labels come from the local recipe. Visual checks cannot establish that every character is correct. Figma may assign a white stroke when continuing a line on a white background. The worker checks the stroke swatch and can set it to black, recording the intervention in `*.contrast.json`. Extra controls for contrast, selection and cleanup are excluded from lesson counts.

For a targeted rerun use a new output directory and append the same space-separated project numbers to both the API and desktop commands. Run the audit on that directory. Use `node scripts/collect-drawings.mjs DEST ORIGINAL RERUN` to assemble a new evidence folder once all projects are verified. Additional rerun folders can follow. Run the audit and report commands again on the assembled folder. The first screenshots remain in `awal` for comparison. The exported sample recordings use fresh IDs and timestamps.

## Releases

Push a `vX.Y.Z` tag matching `package.json` after adding `docs/releases/X.Y.Z.md`. CI checks the source, records and resolves real native controls with two clients, packages the app, and repeats the test against the packaged executable. Only that tested installer is published, with `release-manifest.json` and `SHA256SUMS.txt`. Branch builds create artifacts without publishing releases. There is no automatic updater yet.

Typography uses bundled [Quicksand](https://fonts.google.com/specimen/Quicksand), licensed under the [SIL Open Font License](src/ui/fonts/Quicksand-OFL.txt). Cursor styling is inspired by [Clicky](https://github.com/farzaa/clicky).

### Extended desktop trial

The opt-in long scenario exercises 120 native input actions across two applications, three pause/resume cycles, database ordering and redaction, repeated questions, encrypted membership after restarting the student client, unavailable controls, disabled questions, a second recording, and group closure. It creates its own group and closes it afterward. Run it against a configured live backend to test real AI streaming; it uses the desktop for native input.

```powershell
$env:LIGHTHOUSE_LONG_E2E = '1'
$env:LIGHTHOUSE_E2E_URL = 'https://lighthouse-be.yanzz.dev'
# Optional: target an already-packaged executable instead of source.
$env:LIGHTHOUSE_TEST_EXE = "$pwd/release-0.2.2/win-unpacked/Lighthouse.exe"
npx playwright test
```

Results are written to `test-results/long-session-report.json`; screenshots accompany each completed question. Normal CI continues to run the isolated smoke scenario. These tests cover native accessible test controls, not every third-party application's canvas.

The chat bubble follows your mouse while open. The answer card flips above the input near the bottom edge and shifts left near the right edge. After an answer, the blue companion travels to the resolved control; your real pointer stays under your control. Use Enter to send and Escape to dismiss.

For the optional Windows Calculator test, open Calculator, set `LIGHTHOUSE_REAL_E2E=1` and `LIGHTHOUSE_E2E_URL`, then run `npm test`. Use an empty Calculator session; the test enters 7 + 8.

## Local classroom tools

Open **Kelola kelas** from the group panel to see students with their reported local IP, then select a person for their question history (latest 200 questions per class). A device ID distinguishes devices when IPs change. Only assistants receive device/IP metadata. The assistant's laptop keeps an encrypted cache for offline reading; new questions still require the server. Students see a notice that the assistant can read their name, local IP and questions. Stop opens the session summary automatically.

**Stop** saves an encrypted `.lighthouse` archive in the Lighthouse profile. Open **Manage recordings** to find it. The local archive uses the current Windows profile key. To move a lesson to another computer, open its details, enter a passphrase of at least 12 characters, and choose **Save encrypted copy**. Give the recipient the passphrase through a separate channel. On the receiving computer, use **Import from file**, unlock the copy, and review it before adding it to a class.

Existing plaintext recordings can still be opened with **Import from file**. Files previously saved under `Documents/Lighthouse/Recordings` retain their original format. Import validates the file, generates new event IDs, and uploads a new session to the current group. Classroom uploads use HTTPS and the server processes the recorded steps for live guidance. File encryption covers local storage and shared copies.

Set **Prompt limit per student** when creating a group. A blank default allows unlimited prompts and zero pauses submitted questions for the student. **Manage class** lets assistants change the default or override it for a particular student during the session. The list shows prompt usage and the latest Lighthouse step, including when a page, app, or target needs attention. Automatic advancement and **Continue step** use the existing tutorial without consuming another prompt.

Recordings include scroll direction/delta and drag start/end and sampled path normalized to an accessible target, plus modifiers and supported command shortcuts. The blue companion animates the recorded path on the student's live target, without moving their real pointer. Scroll is acknowledged only inside the target in the recorded direction; drag requires a matching press/release near both endpoints. Canvas targets must expose a unique UI Automation identity; arbitrary Figma canvases, changed zoom/pan or layouts are not certified. The format stores target-relative points, not portable document object coordinates.

| Shortcut | Action |
| --- | --- |
| Alt+L | Student chat |
| Alt+G | Group / classroom panel |
| Alt+H | Hide panel and guidance |
| Alt+Shift+K | Shortcut page |
| Alt+Shift+R | Assistant record / pause / resume |
| Alt+Shift+S | Assistant stop and save |
| Alt+Shift+O | Assistant recording folder |
| Alt+Shift+I | Show or hide the status island |
| Alt+Shift+M | Assistant class dashboard |
| Alt+Shift+P | Assistant progress map |
| Alt+Shift+N | Student continue to the next step |
| Alt+Shift+H | Student ask the assistant to come over (press again to cancel) |
| Enter / Esc | Send question / close chat |

The shortcut page reports registration conflicts. Shortcuts do not execute actions in the student's application.

See [action coverage](docs/action-coverage.md) for the tested gesture model and application-specific limits. Classroom layout references: [Steep](https://mobbin.com/screens/88db9a18-c55d-4103-924b-6bb77ff067e9) and [Hashnode](https://mobbin.com/screens/8e2f4a34-2689-4461-aae2-e0032539b387) via Mobbin.

### Windows file icons and opening recordings

Installing version 0.3.2 or later registers `.lighthouse` as **Lighthouse Recording** with the Lighthouse icon. Double-click opens a preview, then an assistant can add it to their current class. No file is uploaded until import is confirmed. If Windows has a previous default association, choose **Open with > Lighthouse**. Unpacked development builds do not register file icons.

Import preview reference: [Podia on Mobbin](https://mobbin.com/screens/0f4b44b3-bcb0-4c19-80c9-414a89581eab).
## Property checklist and classroom QA (Windows, 0.3.63)

Run from the app repository with the sibling backend built, Node dependencies installed,
and a packaged Lighthouse build at `../demo/lighthouse-0.3.63/win-unpacked/Lighthouse.exe`.
Use a dedicated desktop. Electron tests open multiple windows.

```powershell
npm.cmd run build
node scripts/property-scenarios.mjs
node scripts/class-probe.mjs
$env:LIGHTHOUSE_PROJECT_E2E='properties'
$env:LIGHTHOUSE_TEST_EXE=(Resolve-Path ../demo/lighthouse-0.3.63/win-unpacked/Lighthouse.exe).Path
node node_modules/@playwright/test/cli.js test -g 'Property checklist'
Remove-Item Env:LIGHTHOUSE_PROJECT_E2E,Env:LIGHTHOUSE_TEST_EXE
node scripts/class-evidence.mjs
```

The load probe starts an isolated local backend on port 43826. It imports checklist labels
through a packaged assistant, checks empty progress, simulates 30, 40 and 50 concurrent
student API sessions, and verifies each student's progress through the assistant.
The separate two-client test uses simulated labelled buttons for every instruction.
Neither test verifies editor rendering. Keep a fresh output directory for each run
to avoid mixing evidence. The report reads optional panel snapshots and AI responses
from `../demo/class-qa`. Run `node scripts/panel-probe.mjs HWND state-name` on
an isolated Untitled Figma QA page for read-only target matching. Running
`node scripts/property-guide.mjs ../demo/class-qa/ai --production` separately
creates a real temporary class and sends one targeted AI question per checklist.
