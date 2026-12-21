/**
 * True when the browser can render WebGL 2, which three.js (r163+) requires; otherwise the viewer falls back to
 * the 2D plan and says why (NFR-COMP-02).
 */
export function hasWebGL2(): boolean {
  if (typeof window === 'undefined' || !window.WebGL2RenderingContext) return false;
  try {
    return !!document.createElement('canvas').getContext('webgl2');
  } catch {
    return false;
  }
}
