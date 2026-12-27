// A family that is not installed gets a substitute, in the style of each request: a bold title in
// Helvetica, drawn with Liberation Sans, does not turn bold the regular texts after it (nor the other
// way round). The same check as tests/SubstituteStyleTest of the C# engine, with the fonts of the demo.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FontInfoFt, FontLibrary, PDFFont, TTFontData, memoryFontFile } from '../src/index.js';

const fonts = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'demo', 'public', 'fonts');
const files = ['LiberationSans-Bold', 'LiberationSans-BoldItalic', 'LiberationSans-Italic', 'LiberationSans-Regular'];

function library(): FontLibrary {
  const sources = files.map((f) => memoryFontFile(f + '.woff2', new Uint8Array(fs.readFileSync(path.join(fonts, f + '.woff2')))));
  return new FontLibrary(sources, { platform: 'unix' });
}

/** The style of the face chosen for each request, in order: 0 regular, 1 bold, 2 italic, 3 both. */
function chosen(lib: FontLibrary, family: string, styles: number[]): number[] {
  const info = new FontInfoFt(lib);
  return styles.map((style) => {
    const font = new PDFFont();
    font.lFontName = family;
    font.style = style;
    const data = new TTFontData();
    info.fillFontData(font, data);
    // The file of the face: the names of the font in the PDF follow the request, not the face
    return (data.faceKey.includes('Bold') ? 1 : 0) + (data.faceKey.includes('Italic') ? 2 : 0);
  });
}

describe('The substitute of a missing font', () => {
  const orders = [
    [1, 0, 2, 3, 0, 1],
    [0, 1, 3, 2, 1, 0],
    [3, 0, 1, 2],
  ];
  // Helvetica has an alias (Liberation Sans); the other one gets the default font
  for (const family of ['Helvetica', 'No Such Family'])
    for (const styles of orders)
      it(`${family} keeps the style of each request: ${styles.join(' ')}`, () => {
        const lib = library();
        expect(chosen(lib, family, styles)).toEqual(styles);
        expect(chosen(lib.clone(), family, styles)).toEqual(styles);
      });
});
