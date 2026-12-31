# Local workout library

The web app is designed for a single user on the computer running Docker.
Fastify serves the React interface. A separate worker uses the existing
Node.js analyzer and writes completed results to SQLite.

## Start

Set the container user to your local UID and GID and start the services.

```sh
export SUUNTO_UID="$(id -u)" SUUNTO_GID="$(id -g)"
mkdir -p "${SUUNTO_WEB_AUTH_DIR:-.}/.local"
docker compose up -d --build web worker
```

Open `http://127.0.0.1:3000`. Set `SUUNTO_WEB_PORT` before starting if you
need a different local port. FIT upload and playback of stored charts work
without a Suunto connection. The importer accepts one-session FIT files.
The interface defaults to English. Select **PL** in the header for Polish.
The sun or moon button next to it switches between the light and dark theme.
The browser remembers both choices; the theme follows the system setting until
you first switch it.
For local time in both the library and plots, set `SUUNTO_TIMEZONE` to an
IANA zone such as `Europe/Warsaw` before starting. The default is UTC.

Activities with GPS show a map above the charts. Move the cursor over a
workout chart to highlight the matching route position in active time. You
can pin the cursor and scroll back to the map. The marker disappears when
GPS coverage is too sparse to place it. The route is drawn in the browser
from the retained FIT, including for older workouts. The OpenStreetMap
basemap loads automatically and its tile requests reveal the area shown.
The route is still visible when the basemap tiles are unavailable.

**Play route** under the map moves the marker along the whole route in 20 seconds.
It follows active time, so the marker slows down and speeds up as you did, and
skips pauses. The chart cursor moves with it and shows the readings of each panel;
in a chart zoomed to a lap or a range it waits at the edge. **Pause** holds the
marker and the cursor, and Play route goes on from there. Moving the chart cursor
yourself pauses the playback, which then resumes from the new position. After the
finish, or once you clear the cursor, it starts from the beginning.

The route is colored by the heart-rate zone of each stretch, from gray for zone 1
through blue, green and orange to red for zone 5. The zone limits are the ones
Suunto stored for that workout. A stretch without a heart-rate reading is dotted.
A workout without Suunto zones, such as an imported FIT file, keeps the
single-color route.

Workouts recorded with watch software 2.59 or later can show two tiles with watch estimates.
**EnergySense** (a Suunto beta) is a battery with the energy left at the end.
On the Race 3S, Race 2 and Vertical 2 Suunto currently offers it for
[road and track running only](https://www.suunto.com/sports/News-Articles-container-page/what-is-energysense/),
so a trail run has no such tile. **Lactate threshold** places the maximum heart
rate on a color gauge relative to the threshold heart rate estimated by the
watch. Its five zones start at 65, 80, 89, 95 and 100% of the threshold, so red
means above it.

**Training effect (PTE)** shows the peak training effect from Suunto on the same
kind of gauge, from 0 to 5: each whole number starts the next level, from a minor
effect at 1 to over-reaching at 5.0.

On screens narrower than 1224 px the charts are laid out for the screen width,
so their text keeps its size. Up to 900 px the lap table shows units in its
header. Tap a chart, drag a finger sideways over it or use the time slider to
read all panels; choose a lap to zoom. The SVG download always keeps the
full-size chart.

## Connect Suunto

An approved Suunto API application and valid Developer API subscription are
needed for cloud synchronization. Open **App settings** in the app's header and
set the [password that encrypts the saved keys](#password-for-the-saved-keys).
Then choose **Suunto** and save the client ID, client secret, and subscription key from
[Suunto API Zone](https://apizone.suunto.com/profile). The app shows whether a
secret or key has been saved and leaves that value in place if you submit its
field empty. After you sign in, a green frame with a check mark means Suunto
accepts the saved data. Register the callback `http://127.0.0.1:8765/callback` with Suunto
when configuring a new installation.

Authorize your Suunto account once from the project directory. Use the same
UID, GID, and auth directory settings you used to start the worker.

```sh
docker compose run --rm --no-deps -p 127.0.0.1:8765:8765 \
  -e SUUNTO_OAUTH_BIND_HOST=0.0.0.0 --entrypoint node worker suunto_cloud/cli.mjs oauth
```

Enter the password from the app settings when the command asks for it, then
follow the displayed authorization link in your browser. The worker starts the
initial 30-day import once authorization is available. An initial import that
stopped on an authorization error resumes after you update the credentials or
sign in again. Use **Fetch new activities** for subsequent syncs. The button
shows progress and a notification reports completion. Expand **Last sync
result** in the activity list to see the outcome again after reloading.

Use **Fetch 365 days of history** to add older Suunto activities to the
library. The worker uses the same import queue and reuses activities already
analyzed. Newly downloaded activities become available for AI comparisons as
their analyses finish. The button disappears once the history has been fetched,
because regular syncs keep it up to date. You can also add older FIT files directly.

Each sync also refreshes sleep from the Suunto 247 API into the worker's private
`sleep.json` (the first sync fetches 67 days). Workout charts then show the
pre-workout sleep, nightly HRV, and sleep stages above the workout panels. See
[sleep and HRV context](cli.md#sleep-and-hrv-context) for the calculations.
Analyses finished before sleep was available keep their earlier chart until
they are analyzed again.

Click the **Errors** counter to see the failed job, its message, and the linked
activity where available. Remove individual errors or clear the list. The
workout overview shows the recording model when the FIT file provides a name
or a recognized product identifier.

## Storage and performance

- The `web-data` Docker volume holds the SQLite database, the job queue, input
  FIT files and generated charts. Compose stores this volume outside the
  checkout and mounts it into the web and worker containers at runtime.
- The CLI and web worker share the checkout's `config.json` and `.local/` by
  default. Compose mounts the configuration source read-only. New application
  settings saved by the GUI are read from `.local/config.json` when the root
  configuration has no client ID. OAuth tokens and credentials live in the
  shared writable `.local/` directory. The web server has neither auth mount.
- Set `SUUNTO_WEB_AUTH_DIR` to an existing private directory with the same
  layout to use it for both services. If a previous installation used the
  `web-auth` Docker volume, configure the selected shared location before
  switching. The activity library is stored in the separate `web-data` volume.
- `docker compose stop` or `docker compose down` preserves Docker volumes.
  `docker compose down -v` deletes the project's volumes and stored workouts.
- This version changes the database format, and an older version of the app
  cannot open a library it has upgraded. Stop the services and copy the volume
  before upgrading. The volume name is `suunto-cloud_web-data`, which is the
  Compose project name followed by `_web-data`:

  ```sh
  docker compose stop
  mkdir -p "$HOME/suunto-web-data-backup"
  docker run --rm --user "$(id -u):$(id -g)" -v suunto-cloud_web-data:/data:ro \
    -v "$HOME/suunto-web-data-backup:/backup" node:24-bookworm-slim cp -a /data/. /backup/
  ```
- The list uses indexed, paginated SQLite queries. Details and charts use
  precomputed results, and import tasks run in the worker. SQLite also stores
  the durable queue. A shared cache like Redis would be worth evaluating if
  profiling a larger deployment shows database reads are a bottleneck.

## Password for the saved keys

The client secret, subscription key, Suunto tokens, and OpenAI and Claude keys
are encrypted with a password you choose in **App settings**. The app does not
save a new key before the password is set. Keys saved by an earlier version stay
readable in plain text until then; setting the password encrypts them.

- Use at least 12 characters. The app does not store the password and cannot
  recover it.
- Changing the password does not lock out someone who has both an old copy of the
  auth directory and the old password. In that case restart the worker with
  `docker compose restart worker` and use **I forgot the password**, which is
  offered while the keys are locked. It starts with a new encryption key. Then
  generate new keys with the providers.
- The password is needed after every restart of the worker. Until you enter it,
  Suunto syncs, interpretations and assessments wait in the queue, and race
  details cannot be read from a link. The library, races, charts and FIT imports
  work without it.
- CLI commands that use the saved keys ask for the same password. See
  [credentials in Docker](docker.md#data-and-credentials).
- **I forgot the password** removes the saved keys and Suunto tokens so that you can
  set a new password. Workouts, races and interpretations stay. Enter the keys
  again and repeat the Suunto authorization.
- Encryption protects the files, for example in a backup, a copied disk or
  another account on the computer. While the app is unlocked, the worker keeps
  the encryption key in memory, so anyone who controls Docker or has
  administrator access to the computer can still reach the saved keys.
- The app has no user accounts, and whoever can open an unlocked app can use it.
  It answers only at a `localhost` address. To reach it on another computer, use an
  SSH tunnel, which also encrypts the password on its way.
- Older plain-text copies, such as backups, are not changed. Generate new keys
  with the providers if such a copy may have been read.

The worker derives a key from the password with scrypt and uses AES-256-GCM.
`vault.json` in the auth directory holds the encrypted data key; keep it with the
other files when you copy that directory. An older version of the app cannot
read encrypted keys.

## Planned races

The overview shows the nearest race in a frame, with an icon for a road, trail or
mountain race. Choose **All races** or **Plan a race** there to open the races
page at `/races`, which lists upcoming and past races.

Add a race with its name, date, distance and terrain: road, trail or mountain.
Ascent, one goal time, a main-race flag, a comment, a link to the race page and
an earlier run from the library are optional. A race without a goal or a
reference works the same way.

The countdown counts calendar days from today in the library's time zone, set
by `SUUNTO_TIMEZONE`.

To fill the form from the race page, enter a full link and choose **Fetch
details from the link**. Claude or OpenAI reads the page, which needs a saved key
for that provider. The result only pre-fills the form. Check every field before
you save: a page may describe an earlier edition, so its date can differ from the
race you plan. Pages that need JavaScript or a login may not be readable; then
enter the details yourself.

After the race, the app links the recorded run on its own: a run on the same day
with a similar distance. The race then counts as past, also on the race day. To
correct it, choose a run from that day or the days
next to it, or choose none. Your choice is kept until you change the race date.
The result is compared with the goal by
elapsed time, from start to finish with pauses, as a race is timed. A recording
without that timing uses active time.

An earlier run from the library can be set as a reference to compare with. A
missing reference, or older history, never blocks anything.

## Optional AI interpretation

Open **App settings** and choose **OpenAI** or **Claude**. Paste a key for the
selected provider and click **Save**. Scope a Claude key to one workspace when
you create it. [OpenAI API keys](https://platform.openai.com/api-keys),
[Claude API keys](https://platform.claude.com/settings/keys).

The worker stores each key encrypted in its private auth directory, with mode
`0600`. The interface shows whether a key is saved and lets you remove it from the app.
When you save a key or open its settings, the worker asks that provider for its
list of models. A green frame with a check mark means the provider accepts the
key. This request generates no text and sends no workout data. It does not check
your credit balance. A restricted OpenAI key may work without being confirmed,
because it needs permission to read models.

Choose a **Model** below the key and click **Save**. The list comes from the
provider each time you open the settings, so new models appear without an app
update. The app never switches models on its own: a newer model can cost more and
write differently. When the provider withdraws the chosen model or the key loses
access to it, the settings say so and you choose another one. The list leaves out
models that do not write text or do not accept low reasoning effort, and OpenAI
models set up for clinical or legal questions. OpenAI names only the models, so
this is judged by the name. A model that is already chosen stays on the list.

For file-based OpenAI configuration, mount an existing private key file outside
the checkout with the Compose override. That file takes precedence over the key
saved in the UI. The app only reads it and does not encrypt it. Set its model with
`SUUNTO_WEB_OPENAI_MODEL` instead of the app settings.

```sh
export SUUNTO_WEB_OPENAI_KEY_PATH="$HOME/.config/suunto-web/openai-api-key"
docker compose -f compose.yaml -f compose.ai.yaml up -d --build
```

With a key for only one provider, the other one is hidden on workout and race
pages, unless it has a saved text. Without any key, both are shown.

In a completed workout, click **Interpret activity** under the provider you
want to use. The worker sends selected numeric measurements, laps, and local
summaries of up to 365 days of earlier analyzed workouts in the same sport.
The summaries show typical effort, similar sessions, and the twelve weeks
before the selected activity. A request holds at most the first 100 laps.
Relative effort uses available hrTSS and a
separate device recovery estimate when present. Actual post-workout fatigue
and readiness are outside these measurements.

The request also lists the workouts of all sports from the 14 days before the
selected activity, each with its sport, distance, active time, ascent, average
heart rate, hrTSS, and how many calendar days earlier it was. An effort recorded
twice is sent once. The request also says how many days
ago the selected activity was. Earlier interpretations are not sent.

When planned races exist, an interpretation also receives the nearest upcoming
race and the nearest main race, with the days left from today, and the race this
workout is the result of. The difference from the goal is included only when the
recording covers at least 95 percent of the race distance. A workout from more
than 28 days ago gets no upcoming races.

On a race page, **Assess preparation** asks the provider for an assessment and
tips for a race that is still ahead. The request summarizes the last 12 weeks
per group: running, cycling, walking and hiking, and strength. It also sends
single runs from the last 365 days, such as the longest and the fastest, with
their distance, time, ascent, average heart rate and how many days ago they
were. When an earlier run is set as a reference, the request includes that run
and the same summaries of the 12 weeks before it. It does not return a
day-by-day plan. After you change the race, a saved assessment is marked as
written before the change.

Race requests send each race's name, comment, goal time, distance, ascent,
terrain, main flag, and the number of days left from today. The race date and
link are not sent in these requests. Comments are free text, so any private
details written in a comment are sent too. The link is sent to the chosen
provider only when you ask to read the race page, and the provider opens that
page.

Each provider's result is saved separately. Use **Generate again** to
include newly imported history in a saved interpretation. Workout dates, FIT
files, GPS, account details, and authorization data stay local.
