# Suunto Cloud Training Analysis

[![CI](https://github.com/n0kit31/suunto-cloud-training-analysis/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/n0kit31/suunto-cloud-training-analysis/actions/workflows/ci.yml)
[![Test count](docs/badges/tests.svg)](docs/cli.md#tests)
[![Release 1.19.0](https://img.shields.io/badge/release-1.19.0-blue)](CHANGELOG.md)
[![License: GPL-3.0-or-later](https://img.shields.io/badge/license-GPL--3.0--or--later-blue)](LICENSE)
[![Node.js: 24](https://img.shields.io/badge/Node.js-24-339933?logo=nodedotjs&logoColor=white)](Dockerfile)
[![React: 19](https://img.shields.io/badge/React-19-149ECA?logo=react&logoColor=white)](web/package.json)
[![Fastify: 5](https://img.shields.io/badge/Fastify-5-202020?logo=fastify&logoColor=white)](web/package.json)
[![SQLite](https://img.shields.io/badge/SQLite-local-003B57?logo=sqlite&logoColor=white)](docs/web.md#storage-and-performance)
[![Leaflet: 1.9](https://img.shields.io/badge/Leaflet-1.9-397D03?logo=leaflet&logoColor=white)](web/package.json)
[![Docker Compose](https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker&logoColor=white)](docs/docker.md)

Analyze Suunto workouts locally with a web app and CLI. Import single-session
FIT files, explore routes on a map with synchronized charts, and sync Suunto
Cloud activities with approved API access.

## Local web app

From the checkout, run the following commands with Docker Compose installed.

```sh
export SUUNTO_UID="$(id -u)" SUUNTO_GID="$(id -g)"
mkdir -p "${SUUNTO_WEB_AUTH_DIR:-.}/.local"
docker compose up -d --build web worker
```

Open `http://127.0.0.1:3000`.

- **Import FIT** works offline. Filter the library by sport or date and open
  activities to see metrics, laps, charts, and the watch model when available.
- **Kilometres** above the activity list stacks weekly or monthly distance by
  sport. Click a sport in the legend to show only that sport, and another to
  add it; with none picked the chart shows them all. The date filter sets the
  range.
- **GPS routes** appear above the charts. Move the chart cursor to see the
  corresponding point on the route. The OpenStreetMap basemap uses an internet
  connection and the route is drawn from the local FIT.
- **Suunto sync** imports the most recent 30 calendar days on the first
  successful sync. Later syncs fetch new and changed workouts. Use **Fetch 365
  days of history** to add older activities and **Last sync result** or
  **Errors** to check the outcome.
- **OpenAI and Claude** provide optional coaching feedback on request, using
  selected measurements and laps alongside summaries of earlier workouts in
  the same sport, recent workouts of all sports and the details of planned races.
- **Planned races** track upcoming and past races with a countdown, a goal time
  and the recorded run compared with the goal. OpenAI or Claude can fill in the
  race details from a link and assess your preparation.
- **App settings** hold the Suunto, OpenAI and Claude keys, encrypted with a
  password you choose. Enter it again after every restart to unlock them.
- **English and Polish** are available from the language menu.

The activity library is stored in a local Docker volume. The web worker and CLI
share private Suunto authorization. [Setup, storage, and AI settings](docs/web.md)

### Web app screenshots

The screenshots use synthetic FIT workouts, routes, races, and watch estimates. Map data ©
[OpenStreetMap contributors](https://www.openstreetmap.org/copyright).

![Activity list with the nearest race and its countdown, the weekly Kilometres chart stacked by sport, color-coded sport icons, and filters](docs/screenshots/activity-list.png)

Planned races, with the main one in a red frame:

![Races page with two upcoming races, their countdowns and goals, and a past race with its result compared with the goal](docs/screenshots/races.png)

| Adding a race | Chart cursor on the route |
| --- | --- |
| ![Form of a new race with a link to read the details from, name, date, terrain, distance, ascent, goal time, main race, comment, and reference run](docs/screenshots/race-form.png) | ![Blue route position synchronized with the pinned cursor of the heart-rate chart](docs/screenshots/workout-route-cursor.png) |

| Password for the saved keys | App settings |
| --- | --- |
| ![Setting the password that encrypts the Suunto, OpenAI, and Claude keys](docs/screenshots/key-password.png) | ![Settings with Suunto, OpenAI, Claude, and Password tabs](docs/screenshots/app-settings.png) |

The whole page of a running workout:

![Running workout: readings, training effect, EnergySense and lactate threshold tiles, the GPS route colored by heart-rate zone with start and finish markers, nine chart panels, measurements, and laps](docs/screenshots/workout-overview.png)

## CLI

The CLI runs on Node.js 24 inside Docker. Follow the [Docker setup guide](docs/docker.md#setup)
to prepare the mounted directories before running these commands from the checkout.

| Task | Command |
| --- | --- |
| Build the CLI image | `docker compose build suunto` |
| Show help | `docker compose run --rm suunto --help` |
| Import a local FIT file with charts | `docker compose run --rm -T suunto import-fit /app/suunto-cloud/.local/workout.fit --charts` |
| Download and analyze a day with charts | `docker compose run --rm suunto sync --date 2026-01-15 --analysis --brief --charts` |

Place `workout.fit` in `.local/` for the offline example. For cloud sync,
replace the example date with your workout date and follow the [Suunto authorization guide](docs/docker.md#authorization).
Reports go to `../reports/` and charts to `../visualizations/`.

For local development, install dependencies with `npm ci --ignore-scripts`
and show help with `node suunto_cloud/cli.mjs --help`.

## Documentation

- [Docker setup, OAuth, and FIT import](docs/docker.md)
- [CLI commands, time zones, and recovery metrics](docs/cli.md#usage)
- [Marathon example and synthetic charts](docs/cli.md#example-analysis-marathon)
- [Tests and contributing](docs/cli.md#tests)
- [Changelog](CHANGELOG.md)

## Independence and API access

This project is independent of Suunto Oy. Cloud sync requires an approved OAuth
application and API subscription. API access is subject to Suunto's terms and
eligibility requirements for companies and organizations. Suunto is a trademark
of Suunto Oy. [Suunto API Zone FAQ](https://apizone.suunto.com/faq)

## License

Copyright (C) 2026 Marcin Krzyżanowski.

[GPL-3.0-or-later](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)
