/* Lays out a stored 1200-unit chart for a phone or tablet before its inspector starts.
   Horizontal positions shrink to the frame width; text and vertical sizes stay at 1 unit = 1 px. */
(() => {
  'use strict';
  const source = document.querySelector('.chart-sheet > svg');
  const dataNode = document.getElementById('chart-data');
  const metrics = [...source.querySelectorAll('[data-metric]')];
  if (!metrics.length) return;
  const sheet = source.parentNode;
  const data = JSON.parse(dataNode.textContent);
  const original = source.cloneNode(true);
  const width = sheet.clientWidth;
  const oldLeft = data.left, oldWidth = data.plot_width;
  const left = 50, plotWidth = width - left - 14;
  const narrowNight = 60, tightNight = 38;
  const ns = source.namespaceURI;
  const number = (node, name) => Number(node.getAttribute(name));
  // Axis labels left of the plot keep their distance from it.
  const xAt = x => x < oldLeft ? left - (oldLeft - x) : left + (x - oldLeft) / oldWidth * plotWidth;

  function html(tag, parent, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    parent.append(node);
    return node;
  }

  function drawing(parent, viewBox, nodes) {
    const node = document.createElementNS(ns, 'svg');
    node.setAttribute('viewBox', viewBox);
    node.setAttribute('fill', '#17212b'); // Moved nodes inherited this ink from the full chart.
    node.setAttribute('aria-hidden', 'true');
    node.append(...nodes);
    parent.append(node);
    return node;
  }

  function lines(text, parts, x, step, classes = []) {
    text.replaceChildren(...parts.map((part, index) => {
      const line = document.createElementNS(ns, 'tspan');
      line.setAttribute('x', x);
      line.setAttribute('dy', index ? step : 0);
      if (classes[index]) line.setAttribute('class', classes[index]);
      line.textContent = part;
      return line;
    }));
  }

  function squeeze(group) {
    for (const node of group.querySelectorAll('rect, line, circle, text, polyline, polygon')) {
      if (node.tagName === 'rect') {
        const x = number(node, 'x');
        node.setAttribute('width', xAt(x + number(node, 'width')) - xAt(x));
      }
      for (const name of ['x', 'x1', 'x2', 'cx']) {
        if (node.hasAttribute(name)) node.setAttribute(name, xAt(number(node, name)));
      }
      if (node.hasAttribute('points')) {
        node.setAttribute('points', node.getAttribute('points').split(' ').map(point => {
          const [x, y] = point.split(',');
          return `${xAt(Number(x)).toFixed(2)},${y}`;
        }).join(' '));
      }
    }
  }

  function tiles(parent, groups) {
    const grid = html('div', parent, '', 'chart-tiles');
    grid.style.setProperty('--columns', groups.length === 4 ? 4 : 3);
    for (const group of groups) {
      const tile = html('div', grid, '', 'chart-tile');
      const box = group.querySelector('rect');
      // Computed colors also carry the dark theme.
      const { fill, stroke } = getComputedStyle(box);
      tile.style.background = fill;
      tile.style.borderColor = stroke;
      for (const text of group.querySelectorAll(':scope > text')) {
        const line = html(text.getAttribute('font-weight') ? 'strong' : 'span', tile, text.textContent);
        line.style.color = getComputedStyle(text).fill;
      }
      const icon = group.querySelector('[data-weather-icon]');
      if (icon) drawing(tile, '0 0 58 54', icon.childNodes);
    }
  }

  function history(parent, group, legendY, plotTop) {
    const texts = [...group.querySelectorAll(':scope > text')];
    html('h3', parent, texts[0].textContent);
    texts[0].remove();
    const legend = html('ul', parent, '', 'chart-legend');
    for (const text of texts.filter(node => number(node, 'y') === legendY)) {
      const mark = text.previousElementSibling;
      const box = mark.getBBox();
      const item = html('li', legend);
      drawing(item, `${box.x - 2} ${legendY - 13} ${box.width + 4} 16`, [mark]);
      item.append(text.textContent);
      text.remove();
    }
    // The centered axis caption and the notes below it wrap as HTML. The middle night shares its position.
    const caption = texts.findLastIndex(node => number(node, 'x') === oldLeft + oldWidth / 2);
    const notes = texts.splice(caption);
    for (const node of notes) node.remove();
    const nights = new Set(texts.filter(node => node.getAttribute('text-anchor') === 'middle')
      .map(node => node.getAttribute('x'))).size;
    const pitch = plotWidth / nights;
    let bottom = plotTop, firstDate = true;
    squeeze(group);
    for (const text of group.querySelectorAll('text')) {
      const middle = text.getAttribute('text-anchor') === 'middle';
      const rowLabel = !middle && text.closest('[data-section="spo2-history"]');
      const words = text.textContent.split(/ · | /);
      let last = number(text, 'y');
      if (rowLabel) text.setAttribute('y', last - 6);
      const nightLabel = middle && pitch < narrowNight && last > plotTop + 180;
      if (nightLabel) text.textContent = text.textContent.replace('.0%', '%');
      if (middle && pitch < tightNight) {
        // Later dates keep only the day, and the open marker already means "after workout".
        const date = /^\d\d-\d\d$/.test(text.textContent);
        if (date ? !firstDate : !nightLabel) text.textContent = text.textContent.replace(/^(\d\d-|\D+(?=\d))/, '');
        if (date) firstDate = false;
      }
      if (words.length > 1 && (rowLabel || nightLabel)) {
        lines(text, words, text.getAttribute('x'), 13);
        last += 13;
      }
      bottom = Math.max(bottom, last);
    }
    drawing(parent, `0 ${plotTop} ${width} ${bottom + 8 - plotTop}`, [group]);
    for (const node of notes) if (!node.hasAttribute('data-caption')) html('p', parent, node.textContent);
  }

  function panel(group) {
    const title = group.querySelector(':scope > text');
    const [name, ...note] = title.textContent.split(' · ');
    const ticks = [...group.querySelectorAll('[data-active-tick]')];
    const step = Math.ceil(ticks.length * 36 / plotWidth);
    ticks.forEach((tick, index) => {
      if (index % step === 0) return;
      tick.nextElementSibling.remove();
      tick.remove();
    });
    squeeze(group);
    title.setAttribute('y', number(title, 'y') - 3);
    lines(title, [name, note.join(' · ')], 12, 17, ['chart-title', 'chart-note']);
  }

  const intro = document.createElement('div');
  intro.className = 'chart-intro';
  source.before(intro);
  const notes = html('div', sheet, '', 'chart-notes');
  let heading = true, seenMetric = false;
  (function place(parent) {
    for (const node of [...parent.children]) {
      const section = node.dataset.section;
      if (node.dataset.metric) {
        seenMetric = true;
        panel(node);
        continue;
      }
      if (node.tagName === 'text') {
        // A caption the page hides stays in the full-size chart only.
        if (!node.hasAttribute('data-caption')) {
          html(heading ? 'h2' : node.getAttribute('font-weight') ? 'h3' : 'p', seenMetric ? notes : intro, node.textContent);
        }
        heading = false;
      } else if (section === 'workout-tiles') {
        tiles(intro, node.children);
      } else if (section === 'hrv-history') {
        history(intro, node, 372, 376);
        continue;
      } else if (section === 'sleep-history') {
        history(intro, node, 685, 690);
        continue;
      } else if (node.dataset.tile !== undefined) {
        if (!node.previousElementSibling?.dataset.tile) tiles(intro, parent.querySelectorAll(':scope > [data-tile]'));
        continue;
      } else {
        place(node);
      }
      node.remove();
    }
  })(source.querySelector(':scope > g'));

  data.left = left;
  data.plot_width = plotWidth;
  dataNode.textContent = JSON.stringify(data);
  const top = data.panels[0].top - 50;
  const height = data.panels.at(-1).top + data.panel_height + 60 - top;
  source.setAttribute('viewBox', `0 ${top} ${width} ${height}`);
  source.setAttribute('width', width);
  source.setAttribute('height', height);
  // The SVG download keeps the full-size chart.
  source.cloneNode = () => original.cloneNode(true);

  // The inspector keeps the first geometry, so a rotated device needs a new layout.
  const frameWidth = window.innerWidth;
  let timer;
  window.addEventListener('resize', () => {
    clearTimeout(timer);
    if (window.innerWidth !== frameWidth) timer = setTimeout(() => location.reload(), 250);
  });
})();
