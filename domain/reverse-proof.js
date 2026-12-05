import { writeRgba } from './encode.js';

export const REVERSE_PROOF_EPS = 1e-10;
export const BLACK_BACKGROUND = [0, 0, 0];
export const WHITE_BACKGROUND = [1, 1, 1];
export const PURE_BLUE = [0, 0, 1];

const ZERO_SHIFT = Object.freeze({ dx: 0, dy: 0 });

function isFiniteColor(color) {
  return Array.isArray(color) && color.length === 3 && color.every(Number.isFinite);
}

export function colorsClose(a, b, eps = REVERSE_PROOF_EPS) {
  if (!isFiniteColor(a) || !isFiniteColor(b)) return false;
  return a.every((value, channel) => Math.abs(value - b[channel]) <= eps);
}

export function sameColorSet(colors, candidate, eps = REVERSE_PROOF_EPS) {
  return colors.some(color => colorsClose(color, candidate, eps));
}

/**
 * Compose ordered films over an opaque known background.
 *
 * A calibration shot on black gives the film's premultiplied own color `own`.
 * With neutral transmittance `t`, one film contributes
 * `own + t * colorBehind`.  Layers are supplied from front to back.
 */
export function composeFilms(layers, background) {
  let color = [background[0], background[1], background[2]];
  for (let index = layers.length - 1; index >= 0; index -= 1) {
    const layer = layers[index];
    const t = layer.transmittance;
    color = layer.own.map((value, channel) => value + t * color[channel]);
  }
  return color;
}

/**
 * The black-calibration own color is a premultiplied contribution, so each
 * channel must fit in the film's opaque fraction `1 - t`.
 */
export function calibrationLevelAllowed(own, transmittance, eps = REVERSE_PROOF_EPS) {
  if (!isFiniteColor(own) || !Number.isFinite(transmittance)) return false;
  if (transmittance < -eps || transmittance > 1 + eps) return false;
  const opaqueFraction = 1 - transmittance;
  return own.every(value => value >= -eps && value <= opaqueFraction + eps);
}

function normalizeOffset(offset = {}) {
  return {
    film: offset.film ?? null,
    dx: Number.isInteger(offset.dx) ? offset.dx : 0,
    dy: Number.isInteger(offset.dy) ? offset.dy : 0,
    id: offset.id ?? null,
  };
}

export function identityCondition(id = 'reverse-in-place') {
  return { id, film: null, dx: 0, dy: 0 };
}

export function singleFilmOffset(film, dx, dy = 0, id = `offset-${film}-${dx > 0 ? `right-${dx}` : dx < 0 ? `left-${-dx}` : dx === 0 ? 'zero' : `x-${dx}`}${dy ? `-${dy > 0 ? 'down' : 'up'}-${Math.abs(dy)}` : ''}`) {
  return { id, film, dx, dy };
}

/**
 * Enumerate every per-pixel level pair that explains both stack photographs
 * for one shared front-to-back order.
 *
 * `scenario.calibration.A/B` and `scenario.stack.black/white` are row-major
 * arrays of three-channel linear RGB colors.
 */
export function explainOriginalOrder(scenario, order) {
  const { width, height, levels, calibration, stack } = scenario;
  const stackBackgrounds = scenario.stackBackgrounds ?? {
    black: BLACK_BACKGROUND,
    white: WHITE_BACKGROUND,
  };
  const pixelCount = width * height;
  if (!['AB', 'BA'].includes(order)) throw new Error('原叠放顺序只能是 AB 或 BA');
  if (!Array.isArray(levels?.A) || !Array.isArray(levels?.B)) {
    throw new Error('两片都必须提供已标定透过率档位');
  }
  if (calibration?.A?.length !== pixelCount || calibration?.B?.length !== pixelCount) {
    throw new Error('两张黑底标定图必须与画幅同尺寸');
  }
  if (stack?.black?.length !== pixelCount || stack?.white?.length !== pixelCount) {
    throw new Error('两张叠照必须与画幅同尺寸');
  }

  const explanations = [];
  for (let index = 0; index < pixelCount; index += 1) {
    const ownA = calibration.A[index];
    const ownB = calibration.B[index];
    const observedBlack = stack.black[index];
    const observedWhite = stack.white[index];
    const pairs = [];

    for (const transmittanceA of levels.A) {
      if (!calibrationLevelAllowed(ownA, transmittanceA)) continue;
      for (const transmittanceB of levels.B) {
        if (!calibrationLevelAllowed(ownB, transmittanceB)) continue;

        const layers = order === 'AB'
          ? [
              { film: 'A', own: ownA, transmittance: transmittanceA },
              { film: 'B', own: ownB, transmittance: transmittanceB },
            ]
          : [
              { film: 'B', own: ownB, transmittance: transmittanceB },
              { film: 'A', own: ownA, transmittance: transmittanceA },
            ];

        const reconstructedBlack = composeFilms(layers, stackBackgrounds.black);
        const reconstructedWhite = composeFilms(layers, stackBackgrounds.white);
        if (
          colorsClose(reconstructedBlack, observedBlack)
          && colorsClose(reconstructedWhite, observedWhite)
        ) {
          pairs.push({ A: transmittanceA, B: transmittanceB });
        }
      }
    }
    explanations.push(pairs);
  }
  return explanations;
}

export function findSharedOriginalOrders(scenario) {
  const byOrder = {
    AB: explainOriginalOrder(scenario, 'AB'),
    BA: explainOriginalOrder(scenario, 'BA'),
  };
  const feasibleOrders = ['AB', 'BA'].filter(order =>
    byOrder[order].every(pairs => pairs.length > 0));
  return { byOrder, feasibleOrders };
}

function sourceCoordinate(targetX, targetY, shift, width, height) {
  const dx = shift?.dx ?? 0;
  const dy = shift?.dy ?? 0;
  const x = targetX - dx;
  const y = targetY - dy;
  if (x < 0 || y < 0 || x >= width || y >= height) return null;
  return { x, y, index: y * width + x };
}

function farthestPair(colors) {
  if (colors.length < 2) return colors.slice(0, 1);
  let best = [colors[0], colors[1]];
  let bestDistance = -1;
  for (let i = 0; i < colors.length; i += 1) {
    for (let j = i + 1; j < colors.length; j += 1) {
      const distance = colors[i].reduce((sum, value, channel) =>
        sum + (value - colors[j][channel]) ** 2, 0);
      if (distance > bestDistance) {
        bestDistance = distance;
        best = [colors[i], colors[j]];
      }
    }
  }
  return best;
}

function imagesClose(first, second, eps = REVERSE_PROOF_EPS) {
  return first.length === second.length
    && first.every((color, index) => colorsClose(color, second[index], eps));
}

/**
 * Enumerate complete original explanations.  Each source pixel chooses one
 * coupled `{A, B}` level pair; the same chosen pair is reused wherever that
 * source pixel lands after an offset, including when the two films split at
 * different target pixels.
 */
export function evaluateProofCondition(scenario, originalOrder, conditionInput, explanations, newBackground) {
  const condition = normalizeOffset(conditionInput);
  const proofOrder = originalOrder === 'AB' ? ['B', 'A'] : ['A', 'B'];
  const { width, height } = scenario;
  const pixelCount = width * height;

  const targetLayers = Array.from({ length: pixelCount }, () => []);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const targetIndex = y * width + x;
      for (const film of proofOrder) {
        const shift = condition.film === film ? condition : ZERO_SHIFT;
        const source = sourceCoordinate(x, y, shift, width, height);
        if (source) targetLayers[targetIndex].push({ film, sourceIndex: source.index });
      }
    }
  }

  if (explanations.some(pairs => !Array.isArray(pairs) || pairs.length === 0)) {
    throw new Error('所选原顺序没有可用于打样的完整档位解释');
  }

  const sourceChoices = new Array(pixelCount);
  const distinctImages = [];
  let explanationCount = 0;

  function renderCompleteExplanation() {
    explanationCount += 1;
    const colors = [];
    const rgba = new Uint8ClampedArray(pixelCount * 4);

    for (let targetIndex = 0; targetIndex < pixelCount; targetIndex += 1) {
      const layers = targetLayers[targetIndex].map(usage => {
        const pair = sourceChoices[usage.sourceIndex];
        return {
          film: usage.film,
          sourceIndex: usage.sourceIndex,
          own: scenario.calibration[usage.film][usage.sourceIndex],
          transmittance: pair[usage.film],
        };
      });
      const color = composeFilms(layers, newBackground);
      colors.push(color);
      writeRgba(rgba, targetIndex * 4, color, 1);
    }

    if (!distinctImages.some(image => imagesClose(image.colors, colors))) {
      distinctImages.push({ colors, rgba, sourceChoices: sourceChoices.slice() });
    }
  }

  function enumerateSourcePixels(sourceIndex) {
    if (sourceIndex === pixelCount) {
      renderCompleteExplanation();
      return;
    }
    for (const pair of explanations[sourceIndex]) {
      sourceChoices[sourceIndex] = pair;
      enumerateSourcePixels(sourceIndex + 1);
    }
    sourceChoices[sourceIndex] = null;
  }

  enumerateSourcePixels(0);

  const unique = distinctImages.length === 1;
  const pixelResults = [];
  const ambiguities = [];
  for (let targetIndex = 0; targetIndex < pixelCount; targetIndex += 1) {
    const x = targetIndex % width;
    const y = Math.floor(targetIndex / width);
    const possibleColors = [];
    for (const image of distinctImages) {
      if (!sameColorSet(possibleColors, image.colors[targetIndex])) {
        possibleColors.push(image.colors[targetIndex].slice());
      }
    }

    const pixelResult = {
      x, y, index: targetIndex,
      possibleColors,
      unique: possibleColors.length === 1,
    };
    pixelResults.push(pixelResult);

    if (!pixelResult.unique) {
      ambiguities.push({
        pixel: { x, y },
        possibleColors,
        witnessColors: farthestPair(possibleColors),
      });
    }
  }

  return {
    id: condition.id || `${condition.film ?? 'in-place'}-${condition.dx},${condition.dy}`,
    offset: { film: condition.film, dx: condition.dx, dy: condition.dy },
    proofOrder: proofOrder.slice(),
    status: unique ? 'deliverable' : 'ambiguous',
    unique,
    width,
    height,
    explanationCount,
    distinctImageCount: distinctImages.length,
    pixels: pixelResults,
    ambiguities,
    previewRgba: unique ? distinctImages[0].rgba : null,
    distinctImages: distinctImages.map(image => ({
      colors: image.colors.map(color => color.slice()),
      sourceChoices: image.sourceChoices.map(pair => ({ ...pair })),
    })),
  };
}

/**
 * Full reverse-proof analysis.
 *
 * `options.offsets` contains one whole-pixel move per proof condition.  The
 * reverse in-place condition is always evaluated unless `includeInPlace` is
 * false.
 */
export function analyzeReverseProofs(scenario, options = {}) {
  const newBackground = options.newBackground ?? PURE_BLUE;
  const shared = findSharedOriginalOrders(scenario);

  if (shared.feasibleOrders.length === 0) {
    return {
      status: 'no-shared-order',
      feasibleOrders: [],
      byOrder: shared.byOrder,
      message: '没有一组全图共用的原叠放顺序能解释两张叠照',
    };
  }
  if (shared.feasibleOrders.length > 1) {
    return {
      status: 'both-orders',
      feasibleOrders: shared.feasibleOrders,
      byOrder: shared.byOrder,
      message: 'AB 与 BA 两种全图顺序都成立，不能进入唯一反序打样',
    };
  }

  const originalOrder = shared.feasibleOrders[0];
  const conditions = [];
  if (options.includeInPlace !== false) {
    conditions.push(evaluateProofCondition(
      scenario, originalOrder, identityCondition(options.inPlaceId),
      shared.byOrder[originalOrder], newBackground,
    ));
  }
  for (const offset of options.offsets ?? []) {
    conditions.push(evaluateProofCondition(
      scenario, originalOrder, offset,
      shared.byOrder[originalOrder], newBackground,
    ));
  }

  return {
    status: 'reverse-proof',
    originalOrder,
    reverseOrder: originalOrder === 'AB' ? ['B', 'A'] : ['A', 'B'],
    newBackground: newBackground.slice(),
    byOrder: shared.byOrder,
    conditions,
    deliverable: conditions.every(condition => condition.unique),
  };
}

export function formatColor(color) {
  return `(${color.map(value => {
    const rounded = Math.round(value * 1000000) / 1000000;
    return Object.is(rounded, -0) ? '0' : String(rounded);
  }).join(', ')})`;
}
