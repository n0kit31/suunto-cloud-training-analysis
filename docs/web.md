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
needed for cloud synchronization. Open **App settings → Suunto** in the app's
header and save the client ID, client secret, and subscription key from
[Suunto API Zone](https://apizone.suunto.com/profile). The app shows whether a
secret or key has been saved and leaves that value in place if you submit its
field empty. Register the callback `http://127.0.0.1:8765/callback` with Suunto
when configuring a new installation.

Authorize your Suunto account once from the project directory. Use the same
UID, GID, and auth directory settings you used to start the worker.

```sh
docker compose run --rm --no-deps -p 127.0.0.1:8765:8765 \
  -e SUUNTO_OAUTH_BIND_HOST=0.0.0.0 --entrypoint node worker suunto_cloud/cli.mjs oauth
```

Follow the displayed authorization link in your browser. The worker starts the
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
- The list uses indexed, paginated SQLite queries. Details and charts use
  precomputed results, and import tasks run in the worker. SQLite also stores
  the durable queue. A shared cache like Redis would be worth evaluating if
  profiling a larger deployment shows database reads are a bottleneck.

## Optional AI interpretation

Open **App settings** and choose **OpenAI** or **Claude**. Paste a key for the
selected provider and click **Save**. Scope a Claude key to one workspace when
you create it. [OpenAI API keys](https://platform.openai.com/api-keys),
[Claude API keys](https://platform.claude.com/settings/keys).

The worker stores each key in its private auth directory with mode `0600`.
The interface shows whether a key is saved and lets you remove it from the app.

For file-based OpenAI configuration, mount an existing private key file outside
the checkout with the Compose override. That file takes precedence over the key
saved in the UI.

```sh
export SUUNTO_WEB_OPENAI_KEY_PATH="$HOME/.config/suunto-web/openai-api-key"
docker compose -f compose.yaml -f compose.ai.yaml up -d --build
```

In a completed workout, click **Interpret activity** under the provider you
want to use. The worker sends selected numeric measurements, laps, and local
summaries of up to 365 days of earlier analyzed workouts in the same sport.
The summaries show typical effort, similar sessions, and the twelve weeks
before the selected activity. Relative effort uses available hrTSS and a
separate device recovery estimate when present. Actual post-workout fatigue
and readiness are outside these measurements.

Each provider's result is saved separately. Use **Generate again** to
include newly imported history in a saved interpretation. FIT files, GPS,
workout dates, account details, and authorization data stay local.
