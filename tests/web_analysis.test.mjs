import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { chartHtml } from '../suunto_cloud/reporting/interactive.mjs';
import { analyzeFit } from '../suunto_cloud/web_analysis.mjs';
import { dropCaptions, embedChart } from '../web/server/chart-frame.ts';
import { presentChart } from '../web/server/chart-language.ts';
import { fitActivity } from './support/fit.mjs';

test('web workout chart shows pre-workout sleep and HRV from the private sleep snapshot', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'suunto-web-'));
  const previous = process.env.SUUNTO_PRIVATE_DIR;
  process.env.SUUNTO_PRIVATE_DIR = directory;
  t.after(async () => {
    if (previous === undefined) delete process.env.SUUNTO_PRIVATE_DIR;
    else process.env.SUUNTO_PRIVATE_DIR = previous;
    await rm(directory, { recursive: true, force: true });
  });
  // The synthetic FIT starts at 2021-09-08 01:46:40 UTC.
  await writeFile(join(directory, 'sleep.json'), JSON.stringify({ data: [{ entryData: {
    SleepId: 1, BedtimeStart: '2021-09-07T17:00:00Z', BedtimeEnd: '2021-09-08T01:00:00Z', AvgHRV: 61,
    AvgHRVSampleCount: 12, DeepSleepDuration: 4800, LightSleepDuration: 18000, REMSleepDuration: 6000,
  } }] }));
  const result = await analyzeFit(directory, fitActivity(), 'UTC');
  const chart = await readFile(join(directory, 'chart.html'), 'utf8');
  assert.equal(result.chart, true);
  assert.match(chart, /Nightly HRV/);
  assert.match(chart, /data-section="sleep-history"/);
  assert.equal(presentChart(chart, 'Running', 'en', null), chart);
  const polish = presentChart(chart, 'Running', 'pl', null);
  const footnote = /gaps connected only on chart|Missing metrics omitted\.<|Punkty: zarejestrowane/;
  const sheetHeight = html => Number(html.match(/ height="(\d+)" viewBox="0 0 1200 \1"/)[1]);
  assert.match(chart, footnote);
  assert.match(polish, footnote);
  assert.doesNotMatch(embedChart(chart), footnote);
  assert.doesNotMatch(embedChart(polish, { compact: true }), footnote);
  assert.equal(sheetHeight(embedChart(chart)), sheetHeight(chart) - 50);
  const caption = /Wake date ·|colors:|Workout panels:|After-workout values|Calculated reference|Insufficient history|Data pobudki|Kolory |Wykresy treningu:|Wartości po treningu|referencja:/;
  assert.match(chart, caption);
  assert.match(polish, caption);
  assert.doesNotMatch(dropCaptions(chart), caption);
  assert.doesNotMatch(presentChart(dropCaptions(chart), 'Running', 'pl', null), caption);
  // The emptied captions stay, so the phone layout still finds the notes after them.
  assert.equal(dropCaptions(chart).match(/<text /g).length, chart.match(/<text /g).length);
  assert.match(dropCaptions('<text>Time axis: active workout time · blue bands: interval before a slower workout step</text>'),
    />Blue bands: interval before a slower workout step</);
  assert.match(polish, />Nocne HRV · ostatnie 7 nocy</);
  assert.match(polish, />Fazy snu · te same noce</);
  assert.match(polish, />Sen przed treningiem</);
  assert.match(polish, />12 próbek</);
  assert.doesNotMatch(polish.slice(polish.indexOf("<svg"), polish.indexOf("</svg>")), />[^<]*(Nightly|Sleep|nights|samples|Wake date|reference|workout feeling|Before workout|hours|Deep|Light)[^<]*</);

  await writeFile(join(directory, 'sleep.json'), '{');
  await analyzeFit(directory, fitActivity(), 'UTC');
  assert.doesNotMatch(await readFile(join(directory, 'chart.html'), 'utf8'), /Nightly HRV/);
});

test('Polish chart labels decline the number of nights', () => {
  const counts = [1, 2, 5, 12, 22, 60, 104];
  const html = counts.map(count => `<text>median 46 ms · ${count} nights</text>`).join('') +
    '<text>3/7 nights · calculated</text><script id="chart-data">{}</script>';
  const polish = presentChart(html, 'Running', 'pl', null);
  assert.deepEqual([...polish.matchAll(/· (\d+ [^<]+)</g)].map(match => match[1]),
    ['1 noc', '2 noce', '5 nocy', '12 nocy', '22 noce', '60 nocy', '104 noce']);
  assert.match(polish, />3\/7 nocy · obliczone</);
  assert.equal(presentChart(html, 'Running', 'en', null), html);
});

test('compact charts change the chart data before the inspector reads it', () => {
  const html = chartHtml('<svg/>', { title: 'Run', total_seconds: 60, laps: [] }, 'test.svg');
  const compact = embedChart(html, { compact: true });
  const order = ['<style>:root', '.chart-tiles', '</head>', 'id="chart-data"', "className = 'chart-intro'", 'Local-only inspection']
    .map(part => compact.indexOf(part));
  assert(order.every(index => index >= 0));
  assert.deepEqual(order, order.toSorted((a, b) => a - b));
  assert.doesNotMatch(embedChart(html), /chart-intro|chart-tiles/);
});

test('dark charts have a dark color for every report color', async () => {
  const html = chartHtml('<svg/>', { title: 'Run', total_seconds: 60, laps: [] }, 'test.svg');
  assert.doesNotMatch(embedChart(html, { compact: true }), /color-scheme: dark/);
  const dark = embedChart(html, { compact: true, dark: true });
  const styles = dark.slice(dark.indexOf('color-scheme: dark'), dark.indexOf('</head>'));
  assert(dark.indexOf('.chart-tiles') < dark.indexOf(styles));
  const weatherIcon = ['#4389c2', '#639bc4', '#7292ac', '#7778bf', '#cc801b', '#d0dfef', '#e6ac31', '#f7bb4c'];
  for (const file of ['chart_model.mjs', 'chart_svg.mjs', 'recovery_charts.mjs', 'workout_tiles.mjs', 'interactive.js']) {
    const source = await readFile(new URL(`../suunto_cloud/reporting/${file}`, import.meta.url), 'utf8');
    for (const [color] of source.matchAll(/#[0-9a-f]{6}\b/g)) {
      assert(weatherIcon.includes(color) || styles.includes(`"${color}"`), `${file} uses ${color}`);
    }
  }
});
