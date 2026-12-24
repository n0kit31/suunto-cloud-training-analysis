import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { chartSummary } from '../../suunto_cloud/analysis/chart_summary.mjs';
import { cloudMetrics } from '../../suunto_cloud/analysis/cloud_metrics.mjs';
import { summarizeFit } from '../../suunto_cloud/analysis/fit.mjs';
import { prepareChart } from '../../suunto_cloud/reporting/chart_model.mjs';
import { workoutChart } from '../../suunto_cloud/reporting/chart_svg.mjs';
import { summaryObservations } from '../../suunto_cloud/reporting/summary.mjs';
import { summaryFields } from '../../suunto_cloud/web_analysis.mjs';
import { decodedCases } from '../support/parity.mjs';

const baseline = JSON.parse(readFileSync(new URL('../baselines/decoded-fit-v1.4.0.json', import.meta.url)));

// The complete chart model has thousands of points. Canonicalizing by object
// key preserves their order and lets the fixture record a compact fingerprint.
function chartFingerprint(chart) {
  const canonical = JSON.stringify(chart, (_key, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
  return createHash('sha256').update(canonical).digest('hex');
}

// The elevation axis changed on purpose after v1.4.0. Put its old range back so the
// fingerprint still covers every point and every other axis.
function withOriginalElevationAxis(chart, model) {
  const altitude = model?.panels.find(({ key }) => key === 'elevation')?.groups.flat().map(([, value]) => value);
  if (!altitude) return chart;
  const low = Math.min(...altitude), high = Math.max(...altitude);
  const span = Math.max(high - low, 1);
  const lo = (low + high) / 2 - span;
  return { ...chart, panels: chart.panels.map(panel => panel.key === 'elevation' ? { ...panel, lo, hi: lo + 2 * span } : panel) };
}

for (const [name, { decoded, cloud: source, zone }] of Object.entries(decodedCases())) {
  test(`v1.4.0 parity for synthetic ${name} FIT data`, () => {
    const expected = baseline[name];
    const analysis = summarizeFit(decoded, zone);
    const cloud = cloudMetrics(source, zone);
    const chart = workoutChart(decoded, analysis, cloud, [65, 190])?.interaction ?? null;
    assert.deepEqual(analysis, expected.analysis);
    assert.deepEqual(summaryFields(cloud, decoded), expected.summary);
    assert.deepEqual(summaryObservations(chartSummary(cloud, analysis)), expected.observations);
    const original = withOriginalElevationAxis(chart, prepareChart(decoded, analysis, cloud, [65, 190], true));
    assert.equal(chartFingerprint(original), expected.chartSha256);
  });
}
