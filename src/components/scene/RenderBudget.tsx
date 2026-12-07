import { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';

/*
 * Rendering budget helpers.
 *
 * StaticShadows: everything inside the sun's shadow frustum (the hall, lounges, board housing) is
 * static, and the moving aircraft and vehicles are far outside it. So the 4096 x 4096 shadow map is
 * rendered on load and once more after late geometry settles, instead of on every frame.
 *
 * RenderStats: append ?stats to the URL for a live readout of frame rate, draw calls and triangles
 * (counted across all post-processing passes), to measure changes on real hardware.
 */

export function StaticShadows() {
  const gl = useThree((state) => state.gl);
  useEffect(() => {
    gl.shadowMap.autoUpdate = false;
    gl.shadowMap.needsUpdate = true;
    const settle = window.setTimeout(() => {
      gl.shadowMap.needsUpdate = true;
    }, 1500);
    return () => {
      window.clearTimeout(settle);
      gl.shadowMap.autoUpdate = true;
    };
  }, [gl]);
  return null;
}

const STATS_ENABLED = typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('stats');

function StatsReadout() {
  const gl = useThree((state) => state.gl);
  const panel = useRef<HTMLDivElement | null>(null);
  const window_ = useRef({ start: performance.now(), frames: 0, calls: 0, triangles: 0 });

  useEffect(() => {
    gl.info.autoReset = false;
    const element = document.createElement('div');
    element.style.cssText =
      'position:fixed;left:8px;bottom:8px;z-index:50;padding:6px 8px;background:rgba(0,0,0,.7);color:#9f9;font:11px/1.4 ui-monospace,monospace;pointer-events:none;white-space:pre';
    document.body.appendChild(element);
    panel.current = element;
    return () => {
      element.remove();
      gl.info.autoReset = true;
    };
  }, [gl]);

  // Reset before any pass renders this frame, and read after all of them (priority 1 runs last).
  useFrame(() => gl.info.reset(), -1000);
  useFrame(() => {
    const stats = window_.current;
    stats.frames += 1;
    stats.calls += gl.info.render.calls;
    stats.triangles += gl.info.render.triangles;
    const elapsed = performance.now() - stats.start;
    if (elapsed >= 1000 && panel.current) {
      panel.current.textContent =
        `${((stats.frames * 1000) / elapsed).toFixed(1)} fps\n` +
        `${Math.round(stats.calls / stats.frames)} draw calls\n` +
        `${Math.round(stats.triangles / stats.frames / 1000)}k triangles\n` +
        `${gl.info.programs?.length ?? 0} shader programs`;
      window_.current = { start: performance.now(), frames: 0, calls: 0, triangles: 0 };
    }
  }, 1);
  return null;
}

export function RenderStats() {
  return STATS_ENABLED ? <StatsReadout /> : null;
}
