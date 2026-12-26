import { readFileSync } from 'node:fs';

const compactStyle = readFileSync(new URL('./chart-compact.css', import.meta.url), 'utf8');
const compactScript = readFileSync(new URL('./chart-compact.js', import.meta.url), 'utf8');
const darkStyle = readFileSync(new URL('./chart-dark.css', import.meta.url), 'utf8');
const head = '<head>';
const embedAssets = `<style>main > .help { display: none; }</style><script>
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

export function embedChart(html: string, { compact = false, dark = false } = {}) {
  const styles = (compact ? compactStyle : '') + (dark ? darkStyle : '');
  html = dropFootnotes(html);
  return (compact ? addCompactScript(html) : html)
    .replace(head, () => head + embedAssets)
    .replace('</head>', (end) => styles ? `<style>${styles}</style>${end}` : end);
}
