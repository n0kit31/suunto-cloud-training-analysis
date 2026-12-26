import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { summarizeFit } from '../../suunto_cloud/analysis/fit.mjs';
import { interactionPayload, prepareChart } from '../../suunto_cloud/reporting/chart_model.mjs';
import { workoutChart } from '../../suunto_cloud/reporting/chart_svg.mjs';
import { rescaleArchivedAxes } from '../../suunto_cloud/reporting/axes.mjs';
import { chartHtml } from '../../suunto_cloud/reporting/interactive.mjs';
import { fileURLToPath } from 'node:url';

test('workout chart rescales heart rate while preserving the recorded v1.4.0 timeline and readouts', async () => {
  const expected = JSON.parse(await readFile(new URL('../baselines/web-fit-import-v1.4.0.json', import.meta.url))).chartData;
  const at = seconds => new Date(Date.parse('2021-09-08T01:46:40Z') + seconds * 1000).toISOString();
  const decoded = {
    sessions: [{ sport: 'running' }],
    events: [
      { event: 'timer', event_type: 'start', timestamp: at(0) },
      { event: 'timer', event_type: 'stop', timestamp: at(60) },
    ],
    records: Array.from({ length: 61 }, (_, second) => ({
      timestamp: at(second), heart_rate: 130 + second % 10, distance: second * 3, speed: 3,
    })),
  };
  const cloud = {
    activity_name: 'Running', start_local: '2021-09-08T03:46:40+02:00', stop_local: '2021-09-08T03:47:40+02:00',
  };
  const analysis = summarizeFit(decoded);
  expected.title = expected.title.replace(' · Suunto Race 2', '');
  const legacy = prepareChart(decoded, analysis, cloud, [65, 190], true);
  assert.deepEqual(interactionPayload(legacy, 0), expected);

  const [heartRate, ...otherPanels] = expected.panels;
  const current = prepareChart(decoded, analysis, cloud, null, true);
  assert.deepEqual(interactionPayload(current, 0), {
    ...expected, panels: [{ ...heartRate, lo: 80, hi: 153 }, ...otherPanels],
  });

  const archived = workoutChart(decoded, analysis, cloud, [65, 190]);
  const originalHtml = chartHtml(archived.svg, archived.interaction, 'test.svg');
  const upgraded = rescaleArchivedAxes(originalHtml);
  const chartData = upgraded.split('<script id="chart-data" type="application/json">')[1].split('</script>')[0];
  const heartRatePlot = upgraded.match(/<g data-metric="heart-rate"[^>]*>[\s\S]*?<\/g>/)[0];
  assert.match(heartRatePlot, /text-anchor="end">80<\/text>/);
  assert.match(heartRatePlot, /text-anchor="end">153<\/text>/);
  assert.notEqual(heartRatePlot.match(/<polyline[^>]+>/)[0], originalHtml.match(/<polyline[^>]+>/)[0]);
  assert.deepEqual(JSON.parse(chartData), {
    ...archived.interaction,
    panels: [{ ...archived.interaction.panels[0], lo: 80, hi: 153 }, ...archived.interaction.panels.slice(1)],
  });
  assert.equal(rescaleArchivedAxes(upgraded), upgraded);

  decoded.records[25].heart_rate = 200;
  const withSpike = prepareChart(decoded, summarizeFit(decoded), cloud);
  assert.equal(withSpike.panels[0].hi, 220);
  assert.ok(Math.max(...withSpike.panels[0].groups[0].map(([, bpm]) => bpm)) < 200);
});

test('elevation fills the panel with 10% to spare, also in charts stored with the doubled axis', () => {
  const at = seconds => new Date(Date.parse('2021-09-08T01:46:40Z') + seconds * 1000).toISOString();
  const run = altitude => {
    const decoded = {
      sessions: [{ sport: 'running' }],
      events: [{ event: 'timer', event_type: 'start', timestamp: at(0) }, { event: 'timer', event_type: 'stop', timestamp: at(120) }],
      records: Array.from({ length: 121 }, (_, second) => ({ timestamp: at(second), altitude: altitude(second), distance: second * 3 })),
    };
    return [decoded, summarizeFit(decoded), { activity_name: 'Running', start_local: '2021-09-08T03:46:40+02:00' }];
  };
  const elevation = chart => chart.interaction.panels.find(({ key }) => key === 'elevation');
  const hill = run(second => second < 40 ? 100 : second < 80 ? 150 : 90);
  const current = workoutChart(...hill);
  assert.deepEqual([elevation(current).lo, elevation(current).hi], [84, 156]);
  const flat = elevation(workoutChart(...run(() => 50)));
  assert.deepEqual([flat.lo, flat.hi], [49, 51]);

  const currentHtml = chartHtml(current.svg, current.interaction, 'test.svg');
  assert.equal(rescaleArchivedAxes(currentHtml), currentHtml);
  // The same plot on the old axis: twice the 90–150 m span around its midpoint.
  const { top } = elevation(current);
  const old = y => (top + (180 - (156 - (Number(y) - top) / 170 * 72)) / 120 * 170).toFixed(2);
  const plot = current.svg.match(/<g data-metric="elevation"[\s\S]*?<\/g>/)[0];
  let tick = 0;
  const oldPlot = plot
    .replace(/(text-anchor="end">)\d+/g, (_match, start) => start + (60 + tick++ * 24))
    .replace(/points="([^"]+)"/g, (_match, points) => `points="${points.split(' ').map(point => {
      const [x, y] = point.split(',');
      return Number(y) === top + 170 ? point : `${x},${old(y)}`;
    }).join(' ')}"`);
  const archived = structuredClone(current.interaction);
  Object.assign(elevation({ interaction: archived }), { lo: 60, hi: 180 });
  const upgraded = rescaleArchivedAxes(chartHtml(current.svg.replace(plot, oldPlot), archived, 'test.svg'));
  const numbers = html => html.match(/<g data-metric="elevation"[\s\S]*?<\/g>/)[0].match(/-?\d+(\.\d+)?/g).map(Number);
  const wanted = numbers(currentHtml);
  numbers(upgraded).forEach((value, index) => assert.ok(Math.abs(value - wanted[index]) < 0.02));
  assert.notEqual(oldPlot, plot);
});

test('recorded temperature gets its own panel, also below zero', () => {
  const at = seconds => new Date(Date.parse('2021-09-08T01:46:40Z') + seconds * 1000).toISOString();
  const decoded = {
    sessions: [{ sport: 'running' }],
    events: [{ event: 'timer', event_type: 'start', timestamp: at(0) }, { event: 'timer', event_type: 'stop', timestamp: at(60) }],
    records: Array.from({ length: 61 }, (_, second) => ({
      timestamp: at(second), heart_rate: 130, temperature: second < 30 ? -3 : -1,
    })),
  };
  const cloud = { activity_name: 'Running', start_local: '2021-09-08T03:46:40+02:00', stop_local: '2021-09-08T03:47:40+02:00' };
  const chart = prepareChart(decoded, summarizeFit(decoded), cloud, null, true);
  const panel = chart.panels.find(({ key }) => key === 'temperature');
  assert.equal(panel.unit, '°C');
  assert(panel.lo < -3 && panel.hi > -1);
  decoded.records.forEach(record => delete record.temperature);
  assert.equal(prepareChart(decoded, summarizeFit(decoded), cloud, null, true).panels.some(({ key }) => key === 'temperature'), false);
});

test('chart HTML prevents data from closing a script element', () => {
  const name = 'Run </script><script>alert(1)</script>';
  const html = chartHtml('<svg/>', { title: name, total_seconds: 60, laps: [] }, 'test.svg');
  const data = html.split('<script id="chart-data" type="application/json">')[1].split('</script>')[0];
  assert.equal(JSON.parse(data).title, name);
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
});

test('interactive chart still handles dragging, pinning and switching laps with scaled SVG coordinates', () => {
  const harness = fileURLToPath(new URL('./interactive_harness.cjs', import.meta.url));
  const result = spawnSync(process.execPath, [harness], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Cursor and zoom checks passed/);
});
