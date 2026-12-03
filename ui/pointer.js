export function samplePosition(event, canvas) {
  const box = canvas.getBoundingClientRect();
  return {
    x: Math.max(0, Math.min(canvas.width - 1, Math.floor(canvas.width * (event.clientX - box.left) / box.width))),
    y: Math.max(0, Math.min(canvas.height - 1, Math.floor(canvas.height * (event.clientY - box.top) / box.height))),
  };
}
