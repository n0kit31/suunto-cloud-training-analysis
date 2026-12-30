import React, { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { RefObject } from 'react';
import { useTheme } from './theme';

// Below 1224 px the page is narrower than its full 1160 px, and the 1200-unit drawing would shrink its text with it.
const compactScreen = window.matchMedia('(max-width: 1223px)');

function watchScreen(notify: () => void) {
  compactScreen.addEventListener('change', notify);
  return () => compactScreen.removeEventListener('change', notify);
}

function saveSvg(name: string, svg: string) {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export type ChartSeek = RefObject<((time: number) => void) | null>;

export function ChartFrame({ src, title, onCursor, seek }: {
  src: string; title: string; onCursor: (time: number | null) => void; seek: ChartSeek;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const compact = useSyncExternalStore(watchScreen, () => compactScreen.matches);
  const { theme } = useTheme();
  const [height, setHeight] = useState<number>();

  useLayoutEffect(() => {
    // The sandboxed chart has an opaque origin, so the message cannot name it. It carries a time only.
    seek.current = (time) => frame.current?.contentWindow?.postMessage({ type: 'suunto-chart-seek', time }, '*');
    return () => { seek.current = null; };
  }, [seek]);

  useLayoutEffect(() => {
    function receive(event: MessageEvent) {
      // The sandboxed chart has an opaque origin. Require its exact window.
      if (event.source !== frame.current?.contentWindow || event.origin !== 'null') return;
      const message = event.data;
      if (message?.type === 'suunto-chart-cursor') {
        const time = message.time;
        if (time === null || (Number.isFinite(time) && time >= 0)) onCursor(time);
        return;
      }
      if (message?.type === 'suunto-chart-download') {
        if (typeof message.svg === 'string' && /^[\w.-]+\.svg$/.test(message.name)) saveSvg(message.name, message.svg);
        return;
      }
      if (message?.type !== 'suunto-chart-height' || !Number.isSafeInteger(message.height) ||
          message.height <= 0 || message.height > 100_000) return;
      setHeight(message.height + 1); // The frame also has a one-pixel top border.
    }
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [onCursor]);

  // A new frame per layout and theme: the old document could otherwise reload itself over the new one.
  const url = `${src}${compact ? '&compact=1' : ''}${theme === 'dark' ? '&theme=dark' : ''}`;
  return <iframe key={url} ref={frame} className="workout-chart" title={title} src={url}
    style={{ height }} sandbox="allow-scripts allow-downloads" referrerPolicy="no-referrer" />;
}
