/**
 * Color lint. Pure scanner that reports every color literal that is not a
 * reference to one of the seven theme tokens. The seven declarations inside
 * theme.css are the only place a literal color may be written.
 */

export interface ColorLintFinding {
  file: string;
  line: number;
  value: string;
}

const TOKEN_NAMES = ['paper', 'ink', 'ink-2', 'ink-3', 'hairline', 'poppy', 'poppy-soft'] as const;

const NAMED_COLORS = [
  'aliceblue', 'antiquewhite', 'aqua', 'aquamarine', 'azure', 'beige', 'bisque', 'black',
  'blanchedalmond', 'blue', 'blueviolet', 'brown', 'burlywood', 'cadetblue', 'chartreuse',
  'chocolate', 'coral', 'cornflowerblue', 'cornsilk', 'crimson', 'cyan', 'darkblue', 'darkcyan',
  'darkgoldenrod', 'darkgray', 'darkgreen', 'darkgrey', 'darkkhaki', 'darkmagenta',
  'darkolivegreen', 'darkorange', 'darkorchid', 'darkred', 'darksalmon', 'darkseagreen',
  'darkslateblue', 'darkslategray', 'darkslategrey', 'darkturquoise', 'darkviolet', 'deeppink',
  'deepskyblue', 'dimgray', 'dimgrey', 'dodgerblue', 'firebrick', 'floralwhite', 'forestgreen',
  'fuchsia', 'gainsboro', 'ghostwhite', 'gold', 'goldenrod', 'gray', 'green', 'greenyellow',
  'grey', 'honeydew', 'hotpink', 'indianred', 'indigo', 'ivory', 'khaki', 'lavender',
  'lavenderblush', 'lawngreen', 'lemonchiffon', 'lightblue', 'lightcoral', 'lightcyan',
  'lightgoldenrodyellow', 'lightgray', 'lightgreen', 'lightgrey', 'lightpink', 'lightsalmon',
  'lightseagreen', 'lightskyblue', 'lightslategray', 'lightslategrey', 'lightsteelblue',
  'lightyellow', 'lime', 'limegreen', 'linen', 'magenta', 'maroon', 'mediumaquamarine',
  'mediumblue', 'mediumorchid', 'mediumpurple', 'mediumseagreen', 'mediumslateblue',
  'mediumspringgreen', 'mediumturquoise', 'mediumvioletred', 'midnightblue', 'mintcream',
  'mistyrose', 'moccasin', 'navajowhite', 'navy', 'oldlace', 'olive', 'olivedrab', 'orange',
  'orangered', 'orchid', 'palegoldenrod', 'palegreen', 'paleturquoise', 'palevioletred',
  'papayawhip', 'peachpuff', 'peru', 'pink', 'plum', 'powderblue', 'purple', 'rebeccapurple',
  'red', 'rosybrown', 'royalblue', 'saddlebrown', 'salmon', 'sandybrown', 'seagreen', 'seashell',
  'sienna', 'silver', 'skyblue', 'slateblue', 'slategray', 'slategrey', 'snow', 'springgreen',
  'steelblue', 'tan', 'teal', 'thistle', 'tomato', 'turquoise', 'violet', 'wheat', 'white',
  'whitesmoke', 'yellow', 'yellowgreen',
];

const HEX = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b/g;
const FUNCTIONAL = /\b(?:rgba?|hsla?|oklch|oklab|lab|lch|color)\([^)]*\)/gi;
const TOKEN_VAR = /var\(\s*--color-([a-z0-9-]+)\s*\)/g;
const NAMED = new RegExp(`(?<![\\w-])(?:${NAMED_COLORS.join('|')})(?![\\w-])`, 'gi');
// A property whose value is a color: color, background-color, borderColor, fill, --color-x, ...
const COLOR_PROPERTY =
  /(?<![\w-])(?:--color-[a-z0-9-]+|[a-zA-Z-]*[cC]olor|background|border(?:-[a-z]+)*|outline|fill|stroke|box-?[sS]hadow|text-?[sS]hadow)\s*:\s*([^;}\n]*)/g;
const THEME_DECLARATION = new RegExp(
  `^\\s*--color-(?:${TOKEN_NAMES.join('|')})\\s*:\\s*#[0-9a-fA-F]{6}\\s*;\\s*(?:/\\*.*\\*/\\s*)?$`,
);

function baseName(filePath: string): string {
  const parts = filePath.split(/[\\/]/);
  return parts[parts.length - 1] ?? filePath;
}

function blank(text: string, start: number, length: number): string {
  return text.slice(0, start) + ' '.repeat(length) + text.slice(start + length);
}

interface Hit {
  index: number;
  value: string;
}

function scanLine(line: string, allowDeclaration: boolean): Hit[] {
  const hits: Hit[] = [];
  let rest = line;

  // Unknown token variables are not one of the seven allowed references.
  for (const match of line.matchAll(TOKEN_VAR)) {
    const name = match[1] ?? '';
    if (!(TOKEN_NAMES as readonly string[]).includes(name)) {
      hits.push({ index: match.index, value: match[0] });
    }
    rest = blank(rest, match.index, match[0].length);
  }
  for (const match of line.matchAll(FUNCTIONAL)) {
    hits.push({ index: match.index, value: match[0] });
    rest = blank(rest, match.index, match[0].length);
  }
  if (!allowDeclaration) {
    for (const match of rest.matchAll(HEX)) {
      hits.push({ index: match.index, value: match[0] });
    }
  }
  const hexBlanked = rest.replace(HEX, (m) => ' '.repeat(m.length));
  for (const prop of hexBlanked.matchAll(COLOR_PROPERTY)) {
    const value = prop[1] ?? '';
    const valueStart = prop.index + prop[0].length - value.length;
    for (const named of value.matchAll(NAMED)) {
      hits.push({ index: valueStart + named.index, value: named[0] });
    }
  }
  return hits.sort((a, b) => a.index - b.index);
}

export function scanForDisallowedColors(filePath: string, text: string): ColorLintFinding[] {
  const isTheme = baseName(filePath) === 'theme.css';
  const findings: ColorLintFinding[] = [];
  const lines = text.split(/\r\n|\r|\n/);
  lines.forEach((line, i) => {
    const allowDeclaration = isTheme && THEME_DECLARATION.test(line);
    for (const hit of scanLine(line, allowDeclaration)) {
      findings.push({ file: filePath, line: i + 1, value: hit.value });
    }
  });
  return findings;
}
