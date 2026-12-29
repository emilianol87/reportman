import { EventStreamReader } from "./event-stream-reader";

/** The frames of an event stream, whatever the pieces it comes in. */
describe("the frames of an event stream", () => {
  const bytes = (text: string) => new TextEncoder().encode(text);
  /** Reads the text cut every `size` bytes. */
  const read = (text: string, size: number): string[] => {
    const reader = new EventStreamReader();
    const all = bytes(text);
    const frames: string[] = [];
    for (let i = 0; i < all.length; i += size) frames.push(...reader.push(all.subarray(i, i + size)));
    return [...frames, ...reader.finish()];
  };

  const stream = 'data: {"dataset":"AÑO 数据 😀"}\n\n: a comment\n\nevent: x\ndata:{"n":2}\n\ndata: [DONE]\n\n';
  const expected = ['{"dataset":"AÑO 数据 😀"}', '{"n":2}', "[DONE]"];

  it("gives the same frames cut anywhere, also inside a character", () => {
    for (let size = 1; size <= bytes(stream).length; size++) expect(read(stream, size)).toEqual(expected);
  });

  it("takes CRLF line ends, also cut between the two", () => {
    const crlf = stream.replace(/\n/g, "\r\n");
    for (let size = 1; size <= bytes(crlf).length; size++) expect(read(crlf, size)).toEqual(expected);
  });

  it("gives each frame as soon as its line ends", () => {
    const reader = new EventStreamReader();
    expect(reader.push(bytes("data: on"))).toEqual([]);
    expect(reader.push(bytes("e\ndata: two\nda"))).toEqual(["one", "two"]);
    expect(reader.push(bytes("ta: three"))).toEqual([]);
    expect(reader.finish()).toEqual(["three"]);
    expect(reader.finish()).toEqual([]);
  });

  it("reads a last frame of 30 MB in small pieces without going over it each time", () => {
    const size = 30 * 1024 * 1024;
    const pieceSize = 16 * 1024;
    const piece = new Uint8Array(pieceSize).fill(65);
    const reader = new EventStreamReader();
    const started = performance.now();
    expect(reader.push(bytes("data: "))).toEqual([]);
    for (let sent = 0; sent < size; sent += pieceSize) reader.push(piece.slice());
    const [frame] = reader.push(bytes("\n"));
    const elapsed = performance.now() - started;
    expect(frame!.length).toBe(size);
    // Some 50 ms; looking through everything on every piece took minutes
    expect(elapsed).toBeLessThan(3000);
  });
});
