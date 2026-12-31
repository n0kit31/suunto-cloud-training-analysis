# Changelog

Notable changes to Suunto Cloud Training Analysis are recorded here.

## [Unreleased]

## [1.19.2] - 2026-12-31

### Fixed

- The list of OpenAI models leaves out the healthcare and law variants. They are
  set up for clinical and legal questions, not for training analysis. A variant
  that is already chosen stays on the list.

## [1.19.1] - 2026-12-31

### Security

- Update the transitive `glob` dependency of the web app from 14.0.6 to 15.0.20,
  which fixes four published vulnerabilities in how it skips ignored files
  (GHSA-hp5p-9wvv-f553, GHSA-c2rc-mfgr-7g6v, GHSA-ph72-6qx5-m2gq and
  GHSA-w4g8-mp59-hhc3). The app does not call the affected code. `glob` 15 is
  set as an override, because `@fastify/static` still asks for version 14.

## [1.19.0] - 2026-12-31

### Added

- Planned races: add a race with its distance, terrain and optional details,
  see all races with a countdown on their own page, and read the details from the
  race page with OpenAI or Claude. The overview shows the nearest race in a
  frame with an icon of its terrain. After the race, the recorded run is linked
  automatically and compared with the goal by elapsed time. An earlier run can be
  set as a reference.
- Choose the OpenAI or Claude model in the app settings, next to the key. The list
  comes from the provider, so new models appear without an app update.
- Every page has a footer that names the company behind the app.
- Assess preparation on a race page gives an assessment and tips from recent
  workouts in running, cycling, walking and hiking, and strength.

### Changed

- AI workout interpretations also receive the nearest upcoming race, the nearest
  main race and the race the workout is the result of. Race requests do not send
  the race date. The race link goes to the chosen provider only when you ask to
  read the race page.
- AI workout interpretations also take into account the workouts of all sports
  from the 14 days before the activity. An effort recorded twice counts once.
- With a key for only one AI provider, the other one is no longer shown on
  workout pages, unless it has a saved interpretation.
- AI texts use the full width of the page and are marked with a coach's
  whistle.
- Saved keys in the app settings are shown as asterisks. A green frame with a
  check mark confirms that Suunto, OpenAI or Claude accepts them.
- AI workout interpretations are shorter and more direct, up to about 120 words.
- AI requests use fewer tokens: measurements are sent in a more compact form,
  without three that the texts did not need (the cumulative recovery estimate
  and two sample counts), and OpenAI answers with low reasoning effort, as
  Claude already did.
- AI workout interpretations follow stricter rules on heart-rate drift, pauses,
  single heart-rate peaks and power.
- The library database has a new format. An older version of the app cannot open
  a library upgraded by this version, so copy the `web-data` volume before
  upgrading. [Storage and performance](docs/web.md#storage-and-performance)
  shows the command.

### Security

- Suunto credentials, Suunto tokens, and OpenAI and Claude keys are encrypted
  with a password set in the app settings (AES-256-GCM, scrypt). Set the
  password after upgrading: earlier keys stay in plain text until then, and the
  web app saves no new keys without it. The CLI encrypts keys only once a
  password is set. The password is needed again after every restart and in CLI
  commands that use the keys. An older version of the app cannot read encrypted
  keys. [Password for the saved keys](docs/web.md#password-for-the-saved-keys)

## [1.18.1] - 2026-12-30

### Security

- Update the transitive `minimatch` dependency of the web app from 11.0.9 to
  11.0.31, which fixes two published vulnerabilities: excessive CPU use while
  compiling a pattern (GHSA-p9q2-3w37-w9wr) and a cache weighting bypass
  (GHSA-3924-r96c-gp9w).

### Added

- `SECURITY.md` says which versions get security fixes and how to report a
  vulnerability privately.

## [1.18.0] - 2026-12-30

### Changed

- Workout charts are laid out for the screen width below 1224 px instead of
  900 px, so chart text no longer shrinks on small laptops and tablets.
- Headings use one bold weight, so they look the same on systems whose font has
  no in-between weights. Text sizes in the app come from one scale, and text
  around the charts follows the font size set in the browser.
- The documentation says that Suunto currently offers EnergySense for road and
  track running only. The workout screenshot shows a run instead of a trail run.

### Fixed

- iPhone no longer zooms the page in after a tap on a filter, page number,
  setting or lap choice.
- The lap table header on a phone grows with the screen, up to 12 px from
  415 px of width, instead of staying at 10.4 px.
- Text keeps its size on an iPhone turned sideways, and Firefox on macOS draws
  it as thin as Safari and Chrome do.

## [1.17.0] - 2026-12-30

### Changed

- The web application has a new look. Its grays are the ones the workout charts
  are drawn in, and red is kept for the main action and the route. Blocks no
  longer sit as cards inside cards, headings and labels have no icons, and
  units are set smaller than their values.
- The workout page opens with one band of readings: distance, active time,
  heart rate and pace, followed by training effect, energy and threshold.
  The charts lie flush in their panel.
- The activity list names the state of a workout only while it is queued, being
  analyzed or failed. On a phone a row reads in two lines, with the distance over
  the time and the heart rate. The state of the library is a line of readings
  under the heading.
- In the distance chart, picking a sport in the legend shows only that sport,
  and picking another adds it. With none picked the chart shows them all.
- The workout page hides the explanatory captions of the charts: the time
  axis, the wake dates, the colors of the history charts, the calculated
  reference and the after-workout values. The SVG download and reports made
  from the command line keep them.
- Sync notices sit in the page above the heading instead of floating over the
  buttons. They fade in and out, and wait while the mouse moves over them or
  the keyboard focus is on them. A notice that arrives further down the page
  appears when you are back at the top, and its time starts then.
- The whole row of the activity list opens the workout.
- On touch screens buttons, fields, chart toggles, the controls inside the
  workout charts, and map zoom are at least 44 px tall, and the sync result
  and error links have a touch area of that height. On phones the page arrows
  fill the row.
- The README screenshots show the new look: the Kilometres chart above the
  list, the whole workout page with the watch estimate tiles and the route
  colored by heart-rate zone, the pinned chart cursor, and the settings. They
  still use synthetic workouts only.

### Fixed

- The lap table is tighter on phones, so a typical run fits a 390 px wide
  screen without cutting its last column.
- On phones the first column of the table under the Kilometres chart keeps
  its heading instead of showing "#".
- The page-size select on iOS is as tall as the fields beside it.
- Chart axis labels are 12 px, and the OpenStreetMap link is readable in the
  light theme.

## [1.16.0] - 2026-12-29

### Changed

- The chart cursor follows the route playback, so the readings of every panel move
  with the marker on the map.
- The playback pauses and resumes from the same place instead of stopping. Moving
  the chart cursor pauses it too, and Play route then continues from the new position.

## [1.15.0] - 2026-12-28

### Added

- Play the route from a button under the map: the marker moves smoothly from start
  to finish in 20 seconds, at a pace that follows the workout. Stored workouts need
  no new analysis.

### Fixed

- The route map no longer redraws and resets its zoom each time the open workout
  refreshes.

## [1.14.0] - 2026-12-26

### Added

- Color the route on the map by heart-rate zone, from gray for zone 1 to red for
  zone 5, with the zone limits Suunto stored for the workout. Stored workouts
  need no new analysis. A workout without Suunto zones keeps the single-color
  route.

### Fixed

- Dragging a finger sideways over a workout chart now moves the cursor with it,
  also in stored charts. Dragging up or down still scrolls the page.

## [1.13.0] - 2026-12-26

### Added

- Show the peak training effect (PTE) from Suunto in workout details: a tile with
  the value, its level and a color gauge from 0 to 5. Stored workouts need no new
  analysis.
- Add a temperature panel to the workout charts, from the watch sensor in the FIT
  records. The sensor sits on the wrist, so it reads above the air temperature.
  The panel appears in workouts analyzed from this version on; stored charts stay
  as they are.
- Show descents next to ascents in the laps table, as `+11 m` and `−3 m`. A lap
  without a recorded value shows `0 m`.

### Changed

- On phones, the activity list shows the status beside the activity name instead
  of on a row of its own.
- Workout details no longer show the two method notes under the charts. The CLI
  reports keep them.

### Fixed

- Keep the date filters of the activity list inside their panel on iPhones.
- The laps table no longer scrolls sideways in a narrow desktop window.

## [1.12.0] - 2026-12-24

### Added

- Show Suunto EnergySense and the lactate threshold in workout details: a battery
  with the energy left at the end of a run, and a color gauge with how far the
  maximum heart rate stayed below or went above the threshold. Suunto provides
  these values from watch software 2.59. Stored workouts need no new analysis.

### Changed

- Fit the elevation chart to the route: the axis runs from the lowest to the
  highest point plus 10% at each end, and covers at least 2 m, so climbs and
  descents are easier to see.
  Charts already stored in the web library use the new axis as well.

## [1.11.1] - 2026-12-24

### Fixed

- **Download SVG** in workout details now works in Safari and Firefox, which
  blocked the file because the chart runs in an isolated frame.
- In Safari, the route map follows the dark theme and the language button keeps
  its full width.

## [1.11.0] - 2026-12-24

### Added

- Add a dark theme to the web app, including the workout charts and the route
  map. A button in the header switches between light and dark, and the browser
  remembers the choice. Until the first switch, the app follows the system
  setting. Stored charts need no new analysis, and downloaded SVG files stay light.

### Changed

- The web app needs a browser from about mid-2024 (Chrome 123, Firefox 120,
  Safari 17.5) to show its colors.
- Hide **Fetch 365 days of history** once that history has been fetched.

## [1.10.0] - 2026-12-24

### Changed

- Workout details fit phones and tablets up to 900 px wide without sideways
  scrolling. Charts are laid out for the screen width with readable labels,
  tiles and legends wrap, and the lap table shows units once in its header.
  This also applies to stored charts, without a new analysis. The desktop
  layout is unchanged.

## [1.9.0] - 2026-12-23

### Added

- Show a Kilometres chart above the activity list in the web app: weekly or
  monthly distance stacked by sport for the last 12 periods, with totals, the
  average, and a table view. Click a sport in the legend to hide or show it;
  the date filter sets the range.

## [1.8.1] - 2026-12-18

### Fixed

- Use the correct Polish plural form for night counts in sleep and HRV chart
  labels, for example "1 noc", "2 noce", "5 nocy" and "22 noce".

## [1.8.0] - 2026-12-18

### Added

- Show pre-workout sleep, nightly HRV, the seven-night HRV history, and sleep
  stages above the workout panels in the web app, as in CLI charts.
- Refresh sleep from the Suunto 247 API on every web sync. The first sync
  fetches 67 days for the 60-day HRV reference; later syncs fetch only new
  nights. A failed sleep refresh does not block the activity sync.

### Changed

- Sleep and HRV chart labels follow the selected app language (Polish or
  English).

## [1.7.1] - 2026-12-15

### Fixed

- Make copied application files readable by the non-root container user on
  Linux Docker builders, including GitHub Actions.

## [1.7.0] - 2026-12-15

### Added

- Fetch up to 365 days of Suunto activity history from the web library.
  Existing analyses are reused during the import.
- Jump directly to a page of activities and choose 20, 40, or 100 activities
  per page. The default is 20.
- Document how routes, points of interest, and SuuntoPlus Guides reach a
  compatible Suunto watch.

### Changed

- OpenAI and Claude interpretations compare effort and device recovery
  estimates with earlier workouts in the same sport. Twelve weekly summaries
  give the model context for preparation and coaching feedback.
- The heart-rate axis starts at 80 bpm and ends 10% above the highest recorded
  active sample, rounded up. The web library applies the new scale when opening
  saved charts using their original smoothing and interpolation.

### Fixed

- Show Marathon and Ultra distance badges only for running activities,
  including trail running.
- Make application files readable by the non-root container user when the
  source checkout uses restrictive file permissions.

## [1.6.1] - 2026-12-09

### Fixed

- Skip repeat FIT downloads and analysis for completed activities during Suunto
  sync. Save newer Suunto metadata for manual reanalysis.

## [1.6.0] - 2026-12-05

### Added

- Show distance badges next to the sport in the workout list and details.
  The Marathon medal starts at 42.2 km for any workout. For runs over 50 km,
  the badge is an Ultra trophy. Badges also appear on existing workouts.

## [1.5.0] - 2026-11-26

### Changed

- Run the web worker, Suunto synchronization, workout analysis, charts, and CLI
  on Node.js 24. Verify import results against synthetic outputs from 1.4.0.
- Run the host CLI with `node suunto_cloud/cli.mjs` and the sync shortcut with
  `node sync.mjs`. Docker Compose keeps the same service and command names.

## [1.4.0] - 2026-11-25

### Added

- Run a local workout library with React, Fastify, SQLite, and Docker Compose.
  A background worker reuses the Python analyzer for offline single-session FIT
  imports and Suunto Cloud workouts. [Web app guide](docs/web.md)
- Import the most recent 30 calendar days on the first successful Suunto sync.
  Later syncs fetch new and changed workouts. Save the latest outcome across
  page reloads, with a completion notification and an error list that supports
  individual and bulk dismissal.
- Filter the library by sport or date, with distinct icon colors by activity
  type and an English or Polish interface. Workout details show metrics, laps,
  interactive charts, and the watch model when its name or supported product ID
  is available in the FIT file.
- Show a GPS route map above the charts with green start and red finish markers.
  The chart cursor highlights the corresponding location using active time,
  accounting for pauses. Older activities can reuse their retained FIT files.
- Generate optional OpenAI or Claude interpretations on demand using selected
  workout metrics and lap summaries. Save each provider's results separately
  and manage its local API key from the app settings.

### Changed

- Store web app data in a persistent Docker volume. Share the private Suunto
  configuration and OAuth tokens between the CLI and the worker. Save Suunto
  API settings from the app before completing OAuth. [Storage and configuration](docs/web.md)
- Move embedded charts up by removing the long instructions. Refresh the
  workout screenshots with a synthetic route and synchronized cursor.
  [Web app screenshots](README.md#web-app-screenshots)

### Fixed

- Keep credential updates made while an OAuth sign-in is in progress. Resume a
  rejected first import when authorization is corrected.
- Update the open chart after reanalysis and use the same cadence units in the
  chart and workout summary.
- Number displayed workout laps sequentially from 1.
- Report rejected OpenAI keys separately from quota errors. Localize API errors
  in the web client and isolate Compose smoke tests from private auth directories.

## [1.3.0] - 2026-11-20

### Added

- Show nightly maximum SpO₂ alongside HRV in recovery reports and charts. Include the night after the workout when sleep data is available.
- Show average watch temperature and Suunto's recovery estimate in workout summaries, with the estimated end date and time in the workout's time zone.
- Add chart header tiles for watch temperature, weather with wind and humidity, post-workout heart-rate change rated by Suunto, and recovery time.

### Fixed

- Give Cloud FIT, GPX, reports, and charts workout-specific filenames to prevent overwrites when workouts start at the same time. Older timestamp-only reports can still be regenerated in place.
- Mark synchronization complete after reports and the analysis packet are saved. Record publication failures in the sync manifest.

## [1.2.0] - 2026-11-18

### Added

- `workouts --all` pages through the workout list. `workouts --since DATE` lists workouts started on or after a local date.
- `import-fit` analyzes a local single-session FIT file without API credentials and saves a separate report. Optional HTML and SVG charts can be regenerated offline.
- Interactive charts support drag-to-zoom and lap selection across workout panels, with statistics from recorded samples or FIT lap summaries.

### Changed

- Date-based synchronization reads workout pages back to the week containing the earliest requested date. The default `workouts` command still fetches the latest page.

## [1.1.1] - 2026-11-18

Documentation-only release; application behavior is unchanged from 1.1.0.

### Changed

- The README marathon example is a single SVG exported from the HTML chart, showing the workout feeling and all nine panels.
- Repository privacy rules cover self-contained interactive HTML charts in `docs/examples/`.

### Added

- Self-contained interactive HTML version of the marathon example in `docs/examples/marathon-overview.html`.

### Removed

- Separate power/terrain and running-mechanics example SVGs, now part of the combined overview.

## [1.1.0] - 2026-11-16

### Added

- Offline interactive HTML charts with a synchronized cursor, pinned readouts, keyboard time selection, and SVG downloads.
- Workout summaries and same-week comparisons of available sessions, with distance, active time, and HR-based TSS totals.
- Charts for power, cadence, ground contact, estimated step length, speed, and estimated terrain grade.
- Optional sleep and HRV context from private snapshots, with nightly history, sleep stages, and calculated historical reference colors.
- Activity type, recorded start/end times, and a colored workout feeling tile in chart headers.

### Changed

- Filled, smoothed workout charts, expanded non-HR axes, fixed 10-minute time ticks, and a configurable heart rate range (65–190 bpm by default).
- Refreshed README illustrations with expanded marathon charts and a separate synthetic sleep/HRV example.

### Fixed

- Restored Python 3.9 compatibility and refreshed the test-count badge.

## [1.0.0] - 2026-11-13

First stable release of the Docker-ready CLI for downloading and analyzing
Suunto workouts, with local reports and portable charts.

### Added

- Suunto OAuth authorization, automatic token refresh, and private credential storage.
- Fresh Cloud API workout summaries, original FIT downloads, FIT decoding, and GPX export.
- Analysis of laps, pauses, heart rate, pace, power, running mechanics, and SuuntoPlus fields.
- Markdown and JSON reports, plus SVG charts with active workout time and a continuous, smoothed heart rate line.
- Configurable user time zones for calendar dates, local timestamps, filenames, and reports, including daylight saving transitions.
- Docker and Compose runtime, CLI version reporting, and container image checks.
- GitHub Actions CI, a generated test-count badge, English documentation, and an approved marathon example.
- Documentation of project independence, API access requirements, and installation operator responsibilities.
- Third-party license summary and container checks for runtime and FIT decoder license notices.

### Fixed

- Preserve the matching Node.js license and bundled component notices in the Docker image.

### Release notes

- The official Suunto MCP is a separate agent integration; the CLI accesses Cloud API directly.
- In 1.0.0, workout listing read one API page.
- Credentials, OAuth tokens, raw workout files, and personal reports remain outside the release.
- Licensed under GNU GPL v3 or later (`GPL-3.0-or-later`).

[Unreleased]: https://github.com/n0kit31/suunto-cloud-training-analysis/compare/v1.19.2...develop
[1.19.2]: https://github.com/n0kit31/suunto-cloud-training-analysis/compare/v1.19.1...v1.19.2
[1.19.1]: https://github.com/n0kit31/suunto-cloud-training-analysis/compare/v1.19.0...v1.19.1
[1.19.0]: https://github.com/n0kit31/suunto-cloud-training-analysis/compare/v1.18.1...v1.19.0
[1.18.1]: https://github.com/n0kit31/suunto-cloud-training-analysis/compare/v1.18.0...v1.18.1
[1.18.0]: https://github.com/n0kit31/suunto-cloud-training-analysis/compare/v1.17.0...v1.18.0
[1.17.0]: https://github.com/n0kit31/suunto-cloud-training-analysis/compare/v1.16.0...v1.17.0
[1.16.0]: https://github.com/n0kit31/suunto-cloud-training-analysis/compare/v1.15.0...v1.16.0
[1.15.0]: https://github.com/n0kit31/suunto-cloud-training-analysis/compare/v1.14.0...v1.15.0
[1.14.0]: https://github.com/n0kit31/suunto-cloud-training-analysis/compare/v1.13.0...v1.14.0
[1.13.0]: https://github.com/n0kit31/suunto-cloud-training-analysis/compare/v1.12.0...v1.13.0
[1.12.0]: https://github.com/n0kit31/suunto-cloud-training-analysis/compare/v1.11.1...v1.12.0
[1.11.1]: https://github.com/n0kit31/suunto-cloud-training-analysis/compare/v1.11.0...v1.11.1
[1.11.0]: https://github.com/n0kit31/suunto-cloud-training-analysis/compare/v1.10.0...v1.11.0
[1.10.0]: https://github.com/n0kit31/suunto-cloud-training-analysis/compare/v1.9.0...v1.10.0
[1.9.0]: https://github.com/n0kit31/suunto-cloud-training-analysis/compare/v1.8.1...v1.9.0
[1.8.1]: https://github.com/n0kit31/suunto-cloud-training-analysis/compare/v1.8.0...v1.8.1
[1.8.0]: https://github.com/n0kit31/suunto-cloud-training-analysis/compare/v1.7.1...v1.8.0
[1.7.1]: https://github.com/n0kit31/suunto-cloud-training-analysis/compare/v1.7.0...v1.7.1
[1.7.0]: https://github.com/n0kit31/suunto-cloud-training-analysis/compare/v1.6.1...v1.7.0
[1.6.1]: https://github.com/n0kit31/suunto-cloud-training-analysis/compare/v1.6.0...v1.6.1
[1.6.0]: https://github.com/n0kit31/suunto-cloud-training-analysis/compare/v1.5.0...v1.6.0
[1.5.0]: https://github.com/n0kit31/suunto-cloud-training-analysis/compare/v1.4.0...v1.5.0
[1.4.0]: https://github.com/n0kit31/suunto-cloud-training-analysis/compare/v1.3.0...v1.4.0
[1.3.0]: https://github.com/n0kit31/suunto-cloud-training-analysis/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/n0kit31/suunto-cloud-training-analysis/compare/v1.1.1...v1.2.0
[1.1.1]: https://github.com/n0kit31/suunto-cloud-training-analysis/compare/v1.1.0...v1.1.1
[1.1.0]: https://github.com/n0kit31/suunto-cloud-training-analysis/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/n0kit31/suunto-cloud-training-analysis/tree/v1.0.0
