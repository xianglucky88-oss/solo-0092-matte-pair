import { parseBackground } from '../domain/background.js';
import { replaceBackground } from '../domain/preview.js';
import { diagnosticPixels } from '../domain/diagnostic-view.js';
import { paint } from './canvas-view.js';
import { showStats } from './status.js';
export function renderResult(elements, result) {
  const limit = elements.limit.valueAsNumber / 1000;
  paint(elements.output, result, replaceBackground(result, parseBackground(elements.replacement.value)));
  paint(elements.diagnostic, result, diagnosticPixels(result, elements.mode.value, limit));
  showStats(elements.stats, result, limit);
}
