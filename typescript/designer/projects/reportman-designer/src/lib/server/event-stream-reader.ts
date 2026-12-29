const LINE_END = 10;
const CARRIAGE_RETURN = 13;
/** "data:" */
const DATA = [100, 97, 116, 97, 58];

/**
 * Takes the `data:` lines out of an event stream (one line per frame, as the designer's servers
 * write them), whatever the pieces it arrives in. The last frame of a run carries the PDF in base64,
 * many MB in one line and thousands of pieces: they are kept as they come, the end of the line is
 * looked for only in the new one, and they are joined and decoded once, when it is found. The line
 * end is a byte no other UTF-8 character has inside, so a character cut in two needs no care.
 */
export class EventStreamReader {
  private pieces: Uint8Array[] = [];
  private readonly decoder = new TextDecoder();

  /** The contents of the `data:` lines this piece completes. */
  push(piece: Uint8Array): string[] {
    const frames: string[] = [];
    let start = 0;
    for (let end = piece.indexOf(LINE_END); end >= 0; end = piece.indexOf(LINE_END, start)) {
      this.endLine(piece.subarray(start, end), frames);
      start = end + 1;
    }
    if (start < piece.length) this.pieces.push(piece.subarray(start));
    return frames;
  }

  /** The stream ended: its last line, when it came without a line end. */
  finish(): string[] {
    const frames: string[] = [];
    this.endLine(new Uint8Array(0), frames);
    return frames;
  }

  private endLine(tail: Uint8Array, frames: string[]): void {
    const line = this.join(tail);
    if (!DATA.every((byte, i) => line[i] === byte)) return;
    const from = line[DATA.length] === 32 ? DATA.length + 1 : DATA.length;
    const to = line[line.length - 1] === CARRIAGE_RETURN ? line.length - 1 : line.length;
    frames.push(this.decoder.decode(line.subarray(from, to)));
  }

  private join(tail: Uint8Array): Uint8Array {
    if (this.pieces.length === 0) return tail;
    const pieces = [...this.pieces, tail];
    this.pieces = [];
    const line = new Uint8Array(pieces.reduce((length, piece) => length + piece.length, 0));
    let at = 0;
    for (const piece of pieces) {
      line.set(piece, at);
      at += piece.length;
    }
    return line;
  }
}
