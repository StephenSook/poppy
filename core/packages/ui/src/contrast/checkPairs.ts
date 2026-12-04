import type { ColorToken } from '../tokens.ts';
import { MIN_TEXT_RATIO, roundRatio, tokenRatio } from './contrast.ts';

export interface PublishedPairLike {
  readonly foreground: ColorToken;
  readonly background: ColorToken;
  readonly ratio: number;
}

export interface UsedPair {
  readonly component: string;
  readonly foreground: ColorToken;
  readonly background: ColorToken;
}

function name(foreground: ColorToken, background: ColorToken): string {
  return `(${foreground}, ${background})`;
}

/**
 * Checks a published pair list against the computed ratios and the pairs the
 * UI uses. Returns one message per problem, each naming the pair.
 */
export function checkPairs(
  published: readonly PublishedPairLike[],
  used: readonly UsedPair[],
): string[] {
  const findings: string[] = [];
  for (const pair of published) {
    const label = name(pair.foreground, pair.background);
    if (pair.foreground === 'hairline' || pair.background === 'hairline') {
      findings.push(`pair ${label} uses hairline, which is for grid lines and borders only`);
      continue;
    }
    if (pair.foreground === 'poppy' && pair.background === 'ink') {
      findings.push(`pair ${label} is banned: poppy is never text on ink, use poppy-soft`);
    }
    const computed = tokenRatio(pair.foreground, pair.background);
    if (computed < MIN_TEXT_RATIO) {
      findings.push(
        `pair ${label} ratio ${roundRatio(computed).toFixed(2)} is below ${MIN_TEXT_RATIO}`,
      );
    }
    if (roundRatio(computed) !== pair.ratio) {
      findings.push(
        `pair ${label} published ratio ${pair.ratio} disagrees with computed ${roundRatio(computed).toFixed(2)}`,
      );
    }
  }
  for (const use of used) {
    const label = name(use.foreground, use.background);
    if (use.foreground === 'poppy' && use.background === 'ink') {
      findings.push(`${use.component}: pair ${label} is banned: poppy is never text on ink`);
      continue;
    }
    const listed = published.some(
      (pair) => pair.foreground === use.foreground && pair.background === use.background,
    );
    if (!listed) {
      findings.push(`${use.component}: pair ${label} is missing from the published list`);
    }
  }
  return findings;
}
