const minimumBpm = 80;
const legacyMinimumBpm = 65;
const legacyMaximumBpm = 190;
const minimumElevationAxis = 2; // Meters. Keeps sensor noise on a flat route from filling the panel.
const tickIntervals = 5;
const chartData = /(<script id="chart-data" type="application\/json">)([\s\S]*?)(<\/script>)/;
export const axisNotes = {
  spans: 'The elevation axis adds 10% of the smoothed min-max span at each end. The pace axis doubles the span',
  minimums: 'Minimum data span for pace: 0.5 min/km. Minimum elevation axis: 2 m.',
  footer: 'Non-HR axes: doubled min-max span, for elevation min-max ±10%.',
};
const archivedAxisNotes = {
  spans: 'Pace and elevation axes double the smoothed min-max span',
  minimums: 'Minimum data spans: 0.5 min/km and 1 m.',
  footer: 'Non-HR axes: doubled min-max span.',
};

export function heartRateAxis(observations) {
  const peak = observations.reduce((highest, [, value]) => Number.isFinite(value) ? Math.max(highest, value) : highest, 0);
  const upper = Math.ceil(peak * 11 / 10);
  return [minimumBpm, upper > minimumBpm ? upper : minimumBpm + tickIntervals];
}

export function elevationAxis(points) {
  let low = Infinity;
  let high = -Infinity;
  for (const [, value] of points) {
    low = Math.min(low, value);
    high = Math.max(high, value);
  }
  const middle = (low + high) / 2;
  const half = Math.max((high - low) * 0.6, minimumElevationAxis / 2); // Half of the span plus 10% of it.
  return [middle - half, middle + half];
}

// Stored charts keep the axis they were drawn with, so move their lines and labels to the current one.
function rescale(html, key, axis) {
  const plot = html.match(new RegExp(`<g data-metric="${key}" data-style="area">[\\s\\S]*?</g>`));
  const data = html.match(chartData);
  if (!plot || !data) return html;
  const payload = JSON.parse(data[2]);
  const panel = payload.panels.find(panel => panel.key === key);
  const [lo, hi] = (panel && axis(panel, payload)) ?? [];
  if (lo === undefined || Math.abs(lo - panel.lo) + Math.abs(hi - panel.hi) < 0.001) return html;

  const { top } = panel;
  const height = payload.panel_height;
  const project = y => {
    const value = panel.hi - (Number(y) - top) / height * (panel.hi - panel.lo);
    return (top + (hi - value) / (hi - lo) * height).toFixed(2);
  };
  let tick = 0;
  const scaledPlot = plot[0]
    .replace(/(<text\b[^>]*text-anchor="end">)-?\d+(<\/text>)/g, (_match, start, end) => {
      const label = lo + tick++ * (hi - lo) / tickIntervals;
      return start + label.toFixed(0) + end;
    })
    .replace(/<(polyline|polygon) data-full-plot="" points="([^"]+)"/g, (_match, tag, points) => {
      const coordinates = points.split(' ');
      const scaled = coordinates.map((point, index) => {
        // Keep the two area vertices on the bottom edge when moving the line.
        if (tag === 'polygon' && (index === 0 || index === coordinates.length - 1)) return point;
        const [x, y] = point.split(',');
        return `${x},${project(y)}`;
      });
      return `<${tag} data-full-plot="" points="${scaled.join(' ')}"`;
    });
  if (tick !== tickIntervals + 1) return html;

  panel.lo = lo;
  panel.hi = hi;
  const json = JSON.stringify(payload).replace(/[&<>\u2028\u2029]/g, char =>
    '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'));
  return html.slice(0, plot.index) + scaledPlot + html.slice(plot.index + plot[0].length, data.index) +
    data[1] + json + data[3] + html.slice(data.index + data[0].length);
}

export function rescaleArchivedAxes(html) {
  const heartRate = rescale(html, 'heart-rate', (panel, { observed_hr: observed }) =>
    panel.lo === legacyMinimumBpm && panel.hi === legacyMaximumBpm && observed?.length ? heartRateAxis(observed) : null);
  const elevation = rescale(heartRate, 'elevation', ({ points }) => points.length ? elevationAxis(points) : null);
  return elevation === heartRate ? elevation
    : Object.keys(axisNotes).reduce((text, note) => text.replace(archivedAxisNotes[note], axisNotes[note]), elevation);
}
