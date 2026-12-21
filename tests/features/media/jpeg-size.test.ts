import sharp from "sharp";
import { describe, expect, it } from "vitest";

import { jpegSize } from "@/features/media/domain/jpeg-size";

const SOI = [0xff, 0xd8];
const APP0 = [0xff, 0xe0, 0x00, 0x04, 0x00, 0x00];
const sof = (marker: number, width: number, height: number) => [
  0xff,
  marker,
  0x00,
  0x11,
  0x08,
  height >> 8,
  height & 255,
  width >> 8,
  width & 255,
  0x03,
];

describe("jpegSize", () => {
  it("reads the size of a real JPEG", async () => {
    const jpeg = await sharp({
      create: { width: 123, height: 45, channels: 3, background: "#808080" },
    })
      .jpeg()
      .toBuffer();

    expect(jpegSize(jpeg)).toEqual({ width: 123, height: 45 });
  });

  it("skips other segments and fill bytes, and understands progressive frames", () => {
    expect(jpegSize(new Uint8Array([...SOI, ...APP0, 0xff, ...sof(0xc2, 1200, 630)]))).toEqual({
      width: 1200,
      height: 630,
    });
  });

  it("answers null for what is not a usable JPEG", () => {
    expect(jpegSize(new Uint8Array([1, 2, 3, 4, 5]))).toBeNull();
    expect(jpegSize(new Uint8Array([...SOI]))).toBeNull();
    // Garbage instead of a marker.
    expect(jpegSize(new Uint8Array([...SOI, 0x00, 0x01, 0x00, 0x04]))).toBeNull();
    // A segment length below 2 would loop forever.
    expect(jpegSize(new Uint8Array([...SOI, 0xff, 0xe0, 0x00, 0x01, 0x00, 0x00]))).toBeNull();
    // Truncated frame header, too short a frame, zero size.
    expect(jpegSize(new Uint8Array([...SOI, ...sof(0xc0, 10, 10).slice(0, 6)]))).toBeNull();
    const shortFrame = sof(0xc0, 10, 10);
    shortFrame[3] = 0x05;
    expect(jpegSize(new Uint8Array([...SOI, ...shortFrame]))).toBeNull();
    expect(jpegSize(new Uint8Array([...SOI, ...sof(0xc0, 0, 10)]))).toBeNull();
    // No frame before the data ends (DHT is not a frame).
    expect(jpegSize(new Uint8Array([...SOI, ...APP0, ...sof(0xc4, 10, 10)]))).toBeNull();
  });
});
