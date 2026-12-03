import { paint } from './canvas-view.js';
export function downloadMatte(result, notify) {
  const canvas = document.createElement('canvas');
  paint(canvas, result, result.rgba);
  canvas.toBlob(blob => {
    if (!blob) return notify('PNG 编码失败');
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'matte-pair.png';
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
}
