import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { recoveryContext } from '../suunto_cloud/analysis/sleep.mjs';
import { renderChart } from '../suunto_cloud/reporting/chart_svg.mjs';
import { chartHtml } from '../suunto_cloud/reporting/interactive.mjs';
import { recoveryHeader } from '../suunto_cloud/reporting/recovery.mjs';
import { analyzeFit } from '../suunto_cloud/web_analysis.mjs';
import { embedChart, hideCaptions } from '../web/server/chart-frame.ts';
import { presentChart } from '../web/server/chart-language.ts';
import { Element, parseSvg } from './support/dom.mjs';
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
  // The page hides the marked captions with the embed style; the SVG download keeps their text.
  const shown = html => html.replace(/<text\b[^>]* data-caption="">[^<]*<\/text>/g, '');
  const marked = hideCaptions(chart);
  assert.match(marked, caption);
  assert.doesNotMatch(shown(marked), caption);
  assert.match(presentChart(marked, 'Running', 'pl', null), caption);
  assert.doesNotMatch(shown(presentChart(marked, 'Running', 'pl', null)), caption);
  assert.match(embedChart(marked), /\[data-caption\] \{ display: none; \}/);
  assert.match(embedChart(marked), /\[data-embed\] \{ display: inline; \}/);
  for (const text of [
    'Time axis: active workout time',
    'Workout panels: active time · Recovery panels: local wake date',
    'Feeling colors: 4–5 green, 3 yellow, 1–2 red; missing ratings stay gray.',
    'History colors: green = within reference; yellow = outside; red = large deviation. Feeling: 4–5 green, 3 yellow, 1–2 red.',
    'Calculated reference: central 80% of the preceding 60 days; selected night excluded. Not the Suunto normal range.',
    'Insufficient history for a reference. The 7-day average requires at least 3 nights.',
    'Wake date · workout local time',
    'After-workout values are separate; they do not enter the pre-workout average or reference. Missing nights remain gaps.',
    'Wake date · labels: sleep h:mm · quality /100',
  ]) assert.equal(hideCaptions(`<text x="85">${text}</text>`), `<text x="85" data-caption="">${text}</text>`);
  // With blue bands the page keeps a line that names them, hidden wherever the embed style is missing.
  const bands = 'lue bands: interval before a slower workout step';
  assert.equal(hideCaptions(`<text x="85">Time axis: active workout time · b${bands}</text>`),
    `<text x="85" data-caption="">Time axis: active workout time · b${bands}</text>` +
    `<text x="85" data-embed="" display="none">B${bands}</text>`);
  const banded = chart.replace('>Workout panels: active time · Recovery panels: local wake date<', match => match.slice(0, -1) + ' · b' + bands + '<');
  assert.notEqual(banded, chart);
  assert.match(presentChart(hideCaptions(banded), 'Running', 'pl', null),
    / data-embed="" display="none">Niebieskie pasma: odcinek przed wolniejszym etapem treningu</);
  // The variants this workout does not draw come from the renderer, so a reworded caption cannot stay unmarked.
  const marks = (svg, mark = 'caption') => hideCaptions(svg).split(` data-${mark}=""`).length - 1;
  const subtitle = (work_bands, recovery) => renderChart({ title: 'Run', total_seconds: 60, panels: [], work_bands }, [], 0, recovery);
  for (const recovery of [null, { nights_7d: [{}], before: {} }]) {
    assert.deepEqual([marks(subtitle([], recovery)), marks(subtitle([], recovery), 'embed')], [1, 0]);
    assert.deepEqual([marks(subtitle([[0, 10]], recovery)), marks(subtitle([[0, 10]], recovery), 'embed')], [1, 1]);
  }
  const night = (day, hrv) => ({ entryData: { SleepId: day, BedtimeStart: `2026-01-${day - 1}T22:00:00Z`, BedtimeEnd: `2026-01-${day}T06:00:00Z`,
    AvgHRV: hrv, AvgHRVSampleCount: 12, DeepSleepDuration: 4800, LightSleepDuration: 18000, REMSleepDuration: 6000 } });
  const header = nights => recoveryHeader(recoveryContext({ start_local: '2026-01-25T09:00:00+00:00', stop_local: '2026-01-25T10:00:00+00:00',
    timezone: 'UTC' }, { data: nights.map(day => night(day, 50)) }), 4, 0).lines.join('\n');
  assert.equal(marks(recoveryHeader(null, 4, 0).lines.join('\n')), 1);
  const reference = header(Array.from({ length: 15 }, (_, index) => index + 11));
  assert.match(reference, /60-day HRV reference<\/text>\n[^\n]*>\d+–\d+ ms</);
  assert.equal(marks(reference), marks(header([25])));
  assert.equal(marks(header([25])), marks(chart) - 1);

  // The phone layout runs in a stand-in DOM. It must not turn a hidden caption into a paragraph.
  const page = embedChart(hideCaptions(banded), { compact: true });
  const [, drawn] = page.match(/<div class="chart-sheet">\s*(<svg[\s\S]*?<\/svg>)/);
  assert.match(drawn, caption);
  const svg = parseSvg(drawn);
  const sheet = new Element('div');
  sheet.clientWidth = 390;
  sheet.append(svg);
  const written = [];
  vm.runInNewContext(await readFile(new URL('../web/server/chart-compact.js', import.meta.url), 'utf8'), {
    document: {
      querySelector: () => svg,
      getElementById: () => ({ textContent: page.match(/<script id="chart-data"[^>]*>([\s\S]*?)<\/script>/)[1] }),
      createElement: tag => written[written.push(new Element(tag)) - 1],
      createElementNS: (_namespace, tag) => new Element(tag),
    },
    window: { innerWidth: 390, addEventListener() {} },
    getComputedStyle: () => ({}),
  });
  const paragraphs = written.filter(node => !node.children.length).map(node => node.textContent);
  assert(paragraphs.includes('Nightly HRV · last 7 nights'));
  assert(paragraphs.includes('B' + bands));
  assert.doesNotMatch(paragraphs.join('\n'), caption);
  assert.match(svg.cloneNode().querySelectorAll('[data-caption]').map(node => node.textContent).join('\n'), caption);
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
