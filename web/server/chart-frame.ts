import { readFileSync } from 'node:fs';

const compactStyle = readFileSync(new URL('./chart-compact.css', import.meta.url), 'utf8');
const compactScript = readFileSync(new URL('./chart-compact.js', import.meta.url), 'utf8');
const darkStyle = readFileSync(new URL('./chart-dark.css', import.meta.url), 'utf8');
const head = '<head>';
// The chart lies flush in its panel of the page: no second background, frame or shadow around it.
// These rules follow the styles of the chart, which they change.
// Stored charts carry the styles of the day they were made, so what every chart needs is set here too.
const flushStyle = `:root { background: #ffffff; -webkit-text-size-adjust: 100%; text-size-adjust: 100%; }
main { max-width: none; padding: 0; }
.chart-sheet { border: 0; border-radius: 0; }
.inspector { padding-inline: 20px; box-shadow: none; }
button, .zoom-controls select { border-radius: 8px; }
.zoom-controls select { padding: 7px 8px; background: white; border: 1px solid #bac5cf; }
/* iOS zooms the page in on a focused field with text under 16 px. */
@media (pointer: coarse) { button, .zoom-controls select { min-height: 44px; } .zoom-controls select { font-size: 1rem; } .timeline input { height: 44px; } }
[data-caption] { display: none; }
[data-embed] { display: inline; }
`;
const embedAssets = `<style>main > .help { display: none; } .chart-sheet > svg { touch-action: pan-y; -webkit-touch-callout: none; }</style><script>
(() => {
  if (window.parent === window) return;
  document.documentElement.style.overflowY = 'hidden';
  // Safari and Firefox block a blob download from this sandboxed frame, so the page saves the file.
  const createObjectURL = URL.createObjectURL;
  let file;
  URL.createObjectURL = blob => createObjectURL.call(URL, file = blob);
  document.addEventListener('click', async event => {
    const link = event.target.closest('a[download]');
    if (!link) return;
    event.preventDefault();
    window.parent.postMessage({ type: 'suunto-chart-download', name: link.download, svg: await file.text() }, '*');
  });
  document.addEventListener('DOMContentLoaded', () => {
    let previousHeight = 0;
    const sendHeight = () => {
      // The body follows the chart content. The document height also includes the viewport.
      const height = Math.ceil(document.body.getBoundingClientRect().height);
      if (height === previousHeight) return;
      previousHeight = height;
      window.parent.postMessage({ type: 'suunto-chart-height', height }, '*');
    };
    new ResizeObserver(sendHeight).observe(document.body);
    sendHeight();

    // Observe the inspector shared by stored and newly generated charts.
    const slider = document.getElementById('cursor-slider');
    const overlay = document.querySelector('[data-cursor-overlay]');
    if (!slider || !overlay) return;
    let previousTime; // The first message clears a cursor left by an earlier load.
    const sendCursor = () => {
      const time = overlay.getAttribute('visibility') === 'visible' ? Number(slider.value) : null;
      if (time === previousTime) return;
      previousTime = time;
      window.parent.postMessage({ type: 'suunto-chart-cursor', time }, '*');
    };
    const cursor = new MutationObserver(sendCursor);
    cursor.observe(slider, { attributes: true, attributeFilter: ['aria-valuetext'] });
    cursor.observe(overlay, { attributes: true, attributeFilter: ['visibility'] });
    sendCursor();

    // The route playback of the page moves the cursor. Its own moves are not reported back,
    // so every cursor message comes from the reader.
    window.addEventListener('message', event => {
      const { type, time } = event.data ?? {};
      if (event.source !== window.parent || type !== 'suunto-chart-seek' || !Number.isFinite(time)) return;
      slider.value = time;
      slider.dispatchEvent(new Event('input'));
      previousTime = Number(slider.value);
    });

    // The inspector follows a mouse only. A finger dragged sideways moves the cursor through the slider,
    // which also works in stored charts; up and down still scrolls the page.
    const svg = document.querySelector('.chart-sheet > svg');
    let finger = null;
    svg.addEventListener('pointerdown', event => {
      if (event.pointerType !== 'touch') return;
      const { left, plot_width: width } = JSON.parse(document.getElementById('chart-data').textContent);
      finger = { id: event.pointerId, x: event.clientX, left, width, dragging: false };
    });
    svg.addEventListener('pointermove', event => {
      if (finger?.id !== event.pointerId) return;
      if (!finger.dragging && Math.abs(event.clientX - finger.x) < 8) return;
      finger.dragging = true;
      const x = new DOMPoint(event.clientX, event.clientY).matrixTransform(svg.getScreenCTM().inverse()).x;
      const from = Number(slider.min), to = Number(slider.max);
      slider.value = from + Math.min(1, Math.max(0, (x - finger.left) / finger.width)) * (to - from);
      slider.dispatchEvent(new Event('input'));
    });
    for (const end of ['pointerup', 'pointercancel']) {
      svg.addEventListener(end, event => { if (finger?.id === event.pointerId) finger = null; });
    }
  });
})();
</script>`;

// Phones and tablets get their own layout of the same stored chart. It changes the
// chart data, so it has to run between the data block and the inspector script.
function addCompactScript(html: string) {
  const dataEnd = html.indexOf('</script>', html.indexOf('<script id="chart-data"')) + '</script>'.length;
  return `${html.slice(0, dataEnd)}\n<script>${compactScript}</script>${html.slice(dataEnd)}`;
}

// The workout page leaves out the two method notes under the last panel and the room they took.
const footnotes = /(?:<text x="85" y="\d+" font-size="14">[^<]*<\/text>\s*){2}(?=<\/g>\s*<\/svg>)/;
const footnoteRoom = 50;

function dropFootnotes(html: string) {
  if (!footnotes.test(html)) return html;
  return html.replace(footnotes, '').replace(/( height=")(\d+)(" viewBox="0 0 \d+ )\2"/,
    (_original, start, height, box) => `${start}${Number(height) - footnoteRoom}${box}${Number(height) - footnoteRoom}"`);
}

// The workout page hides the captions that explain the axes and the colors. They stay in the chart,
// marked for the embed style, so the SVG download keeps them.
const axisCaption = /(<text\b[^>]*)>((?:Time axis: active workout time|Workout panels: active time · Recovery panels: local wake date)(?: · b(lue bands: [^<]*))?)<\/text>/;
const captions = [
  'Feeling colors: 4–5 green, 3 yellow, 1–2 red; missing ratings stay gray.',
  'History colors: green = within reference; yellow = outside; red = large deviation. Feeling: 4–5 green, 3 yellow, 1–2 red.',
  'Calculated reference: central 80% of the preceding 60 days; selected night excluded. Not the Suunto normal range.',
  'Insufficient history for a reference. The 7-day average requires at least 3 nights.',
  'Wake date · workout local time',
  'After-workout values are separate; they do not enter the pre-workout average or reference. Missing nights remain gaps.',
  'Wake date · labels: sleep h:mm · quality /100',
];

// Takes the stored English chart, before its labels are translated.
export function hideCaptions(html: string) {
  // The page still says what the blue bands are. That line is hidden wherever the embed style is missing.
  html = html.replace(axisCaption, (_original, tag, caption, bands) => `${tag} data-caption="">${caption}</text>` +
    (bands ? `${tag} data-embed="" display="none">B${bands}</text>` : ''));
  for (const caption of captions) html = html.replace(`>${caption}<`, ` data-caption="">${caption}<`);
  return html;
}

export function embedChart(html: string, { compact = false, dark = false } = {}) {
  const styles = flushStyle + (compact ? compactStyle : '') + (dark ? darkStyle : '');
  html = dropFootnotes(html);
  return (compact ? addCompactScript(html) : html)
    .replace(head, () => head + embedAssets)
    .replace('</head>', (end) => `<style>${styles}</style>${end}`);
}
