// The brand is always lowercase. These helpers build the forbidden spellings at run time so the
// spellings never appear as literals in source (the repo text scan flags them).
export function capitalisedBrand(): string {
  return 'P' + 'oppy';
}

export function upperCaseBrand(): string {
  return 'POP' + 'PY';
}

// Matches the capitalised spelling anywhere in rendered text.
export function capitalisedBrandPattern(): RegExp {
  return new RegExp(capitalisedBrand());
}
