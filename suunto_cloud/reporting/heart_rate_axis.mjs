const minimumBpm = 80;
const legacyMinimumBpm = 65;
const legacyMaximumBpm = 190;
const tickIntervals = 5;
const chartData = /(<script id="chart-data" type="application\/json">)([\s\S]*?)(<\/script>)/;
const heartRatePlot = /<g data-metric="heart-rate" data-style="area">[\s\S]*?<\/g>/;

export function heartRateAxis(observations) {
  const peak = observations.reduce((highest, [, value]) => Number.isFinite(value) ? Math.max(highest, value) : highest, 0);
  const upper = Math.ceil(peak * 11 / 10);
  return [minimumBpm, upper > minimumBpm ? upper : minimumBpm + tickIntervals];
}

export function rescaleArchivedHeartRate(html) {
  if (!html.includes(`"lo":${legacyMinimumBpm},"hi":${legacyMaximumBpm}`)) return html;
  const plot = html.match(heartRatePlot);
  const data = html.match(chartData);
  if (!plot || !data) return html;
  const payload = JSON.parse(data[2]);
  const panel = payload.panels.find(({ key }) => key === 'heart-rate');
  if (panel?.lo !== legacyMinimumBpm || panel.hi !== legacyMaximumBpm || !payload.observed_hr?.length) return html;

  const [lo, hi] = heartRateAxis(payload.observed_hr);
  const { top } = panel;
  const height = payload.panel_height;
  const project = y => {
    const bpm = panel.hi - (Number(y) - top) / height * (panel.hi - panel.lo);
    return (top + (hi - bpm) / (hi - lo) * height).toFixed(2);
  };
  let tick = 0;
  const scaledPlot = plot[0]
    .replace(/(<text\b[^>]*text-anchor="end">)\d+(<\/text>)/g, (_match, start, end) => {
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
