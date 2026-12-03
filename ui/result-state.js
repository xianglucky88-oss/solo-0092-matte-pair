export function clearResult(elements) {
  elements.output.width = 0;
  elements.diagnostic.width = 0;
  elements.export.disabled = true;
  elements.x.disabled = true;
  elements.y.disabled = true;
  elements.stats.textContent = '等待解算';
  elements.probe.textContent = '';
}
export function configureProbe(elements, result) {
  elements.x.max = result.width - 1;
  elements.y.max = result.height - 1;
  elements.x.value = Math.floor(result.width / 2);
  elements.y.value = Math.floor(result.height / 2);
  elements.x.disabled = false;
  elements.y.disabled = false;
}
