import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { circleMarker, control, divIcon, latLngBounds, map, marker, polyline, tileLayer } from 'leaflet';
import type { CircleMarker, LatLngTuple, Map } from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Pause, Play } from 'lucide-react';
import { useResource } from './api';
import type { ChartSeek } from './ChartFrame';
import { useLanguage } from './i18n';
import { routeMarkerShapes } from './route-markers';
import { playbackPosition, playbackTime, routePosition, routeSamples, zoneRuns } from './route-position';
import type { TimedPoint } from './route-position';

const playbackMs = 20_000;

function routeMarker(point: LatLngTuple, kind: keyof typeof routeMarkerShapes, label: string) {
  const isStart = kind === 'start';
  return marker(point, {
    title: label,
    icon: divIcon({
      className: `route-map-marker route-${kind}`,
      iconSize: [22, 22],
      iconAnchor: [11, isStart ? 22 : 0],
      html: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle class="route-marker-bg" cx="12" cy="12" r="11"/><path class="route-marker-glyph" d="${routeMarkerShapes[kind]}"/></svg>`,
    }),
  }).bindTooltip(label, { direction: isStart ? 'top' : 'bottom', offset: [0, isStart ? -22 : 22] });
}

export default function WorkoutRouteMap({ url, children, chartCursor, seekChart, zones }: {
  url: string; children: ReactNode; chartCursor: { time: number | null }; seekChart: ChartSeek; zones: number[] | null;
}) {
  const { t } = useLanguage();
  const container = useRef<HTMLDivElement>(null);
  const cursor = useRef<{ map: Map; dot: CircleMarker }>(null);
  // The active time at the marker. A paused playback resumes from it.
  const clock = useRef<number | null>(null);
  const { data, error, loading } = useResource<{ segments: TimedPoint[][] | null }>(url, 0, 0);
  const segments = data?.segments;
  const samples = useMemo(() => routeSamples(segments ?? []), [segments]);
  const [tileError, setTileError] = useState(false);
  const [playing, setPlaying] = useState(false);
  const zoomIn = t('Powiększ');
  const zoomOut = t('Pomniejsz');
  const startLabel = t('Start');
  const finishLabel = t('Meta');

  useEffect(() => {
    const element = container.current;
    const lines = segments?.map(line => line.map(([lat, lon]): LatLngTuple => [lat, lon]));
    const start = lines?.[0]?.[0];
    const finish = lines?.at(-1)?.at(-1);
    if (!element || !lines || !start || !finish) return;

    const instance = map(element, { scrollWheelZoom: false, maxZoom: 19, zoomControl: false });
    control.zoom({ zoomInTitle: zoomIn, zoomOutTitle: zoomOut }).addTo(instance);
    const tiles = tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>',
      referrerPolicy: 'origin',
      maxZoom: 19,
      updateWhenIdle: true,
    });
    tiles.on('loading', () => setTileError(false));
    tiles.on('tileerror', () => setTileError(true));
    instance.attributionControl.setPrefix(false);

    // A long workout changes zone hundreds of times, so each zone is one layer with all its stretches.
    const stretches: LatLngTuple[][][] = [];
    for (const { zone, points } of segments!.flatMap((line) => zoneRuns(line, zones, (point) => point[3]))) {
      (stretches[zone + 1] ??= []).push(points.map(([lat, lon]): LatLngTuple => [lat, lon]));
    }
    // The stylesheet colors a zone in both themes; the red is for a trace without zones.
    stretches.forEach((lines, zone) => polyline(lines,
      { className: zones ? `route-zone-${zone}` : 'route-line', color: '#c31633', weight: 4, interactive: false }).addTo(instance));
    routeMarker(start, 'start', startLabel).addTo(instance);
    routeMarker(finish, 'finish', finishLabel).addTo(instance);
    instance.fitBounds(latLngBounds(lines.flat()), { padding: [26, 26], maxZoom: 17 });
    tiles.addTo(instance);
    const dot = circleMarker(start, {
      radius: 7, color: '#fff', weight: 3, fillColor: '#24679c', fillOpacity: 1, interactive: false,
    });
    cursor.current = { map: instance, dot };
    const resize = new ResizeObserver(() => instance.invalidateSize({ pan: false }));
    resize.observe(element);
    return () => {
      resize.disconnect();
      instance.remove();
      cursor.current = null;
    };
  }, [segments, zones, startLabel, finishLabel, zoomIn, zoomOut]);

  // A move the reader makes in the chart pauses the playback and takes the marker over.
  useEffect(() => {
    setPlaying(false);
    clock.current = chartCursor.time;
  }, [chartCursor]);

  // Pausing leaves the marker where the playback put it.
  useEffect(() => {
    const layer = cursor.current;
    if (!layer) return;
    const point = routePosition(samples, clock.current);
    if (point) {
      layer.dot.setLatLng(point).addTo(layer.map).bringToFront();
    } else {
      layer.dot.remove();
    }
  }, [samples, chartCursor, startLabel, finishLabel, zoomIn, zoomOut]);

  useEffect(() => {
    if (!playing) return;
    const from = clock.current;
    const start = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const time = clock.current = playbackTime(samples, from, Math.max(0, now - start) / playbackMs);
      const layer = cursor.current;
      const point = playbackPosition(samples, time);
      if (layer && point) layer.dot.setLatLng(point).addTo(layer.map);
      seekChart.current?.(time);
      if (time >= samples[samples.length - 1][0]) return setPlaying(false);
      frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [samples, playing, seekChart]);

  if (loading) return <p className="muted" role="status">{t('Wczytywanie mapy…')}</p>;
  if (error || !segments) return <>
    <p className="text-error" role="alert">{t('Nie udało się wczytać mapy.')}</p>
    {children}
  </>;
  return <>
    <div className="route-map" ref={container} role="region" aria-label={t('Mapa trasy GPS')} />
    {tileError && <p className="muted" role="status">{t('Część podkładu mapy jest niedostępna.')}</p>}
    {samples.length > 1 && <button type="button" className="button route-play" onClick={() => setPlaying(!playing)}>
      {playing ? <Pause size={17} aria-hidden="true" /> : <Play size={17} aria-hidden="true" />}
      {playing ? t('Wstrzymaj') : t('Odtwórz trasę')}
    </button>}
  </>;
}
