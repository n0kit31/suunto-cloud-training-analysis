import React, { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';

// The same breakpoint as the tablet rules in styles.css.
const compactScreen = window.matchMedia('(max-width: 900px)');

function watchScreen(notify: () => void) {
  compactScreen.addEventListener('change', notify);
  return () => compactScreen.removeEventListener('change', notify);
}

export function ChartFrame({ src, title, onCursor }: {
  src: string; title: string; onCursor: (time: number | null) => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const compact = useSyncExternalStore(watchScreen, () => compactScreen.matches);
  const [height, setHeight] = useState<number>();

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
      if (message?.type !== 'suunto-chart-height' || !Number.isSafeInteger(message.height) ||
          message.height <= 0 || message.height > 100_000) return;
      setHeight(message.height + 1); // The frame also has a one-pixel top border.
    }
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [onCursor]);

  // A new frame per layout: the old document could otherwise reload itself over the new one.
  return <iframe key={compact ? 'compact' : 'full'} ref={frame} className="workout-chart" title={title} src={compact ? `${src}&compact=1` : src}
    style={{ height }} sandbox="allow-scripts allow-downloads" referrerPolicy="no-referrer" />;
}
