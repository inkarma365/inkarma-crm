import { describe, expect, it } from "vitest";
import { fitLogo, readImageInfo } from "@/domain/image-header";
import { logoFixture, makePng } from "../helpers/images";

describe("readImageInfo", () => {
  it("reads a PNG", () => {
    expect(readImageInfo(makePng(300, 120))).toEqual({ mime: "image/png", width: 300, height: 120 });
  });

  it("reads a baseline and a progressive JPEG", () => {
    expect(readImageInfo(logoFixture("baseline.jpg"))).toEqual({ mime: "image/jpeg", width: 240, height: 80 });
    expect(readImageInfo(logoFixture("progressive.jpg"))).toEqual({ mime: "image/jpeg", width: 240, height: 80 });
  });

  it("flags an interlaced PNG and a CMYK JPEG as unsupported", () => {
    expect(readImageInfo(logoFixture("interlaced.png"))).toMatchObject({ mime: "image/png", width: 240, height: 80, unsupported: "interlaced" });
    expect(readImageInfo(logoFixture("cmyk.jpg"))).toMatchObject({ mime: "image/jpeg", unsupported: "cmyk" });
  });

  it("rejects an SVG, text and empty input", () => {
    expect(readImageInfo(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>'))).toBeNull();
    expect(readImageInfo(Buffer.from("hello world"))).toBeNull();
    expect(readImageInfo(new Uint8Array())).toBeNull();
  });

  it("rejects truncated files", () => {
    const png = makePng(100, 100);
    for (const n of [0, 8, 16, 24, 28]) expect(readImageInfo(png.subarray(0, n)), `png ${n}`).toBeNull();
    const jpg = logoFixture("baseline.jpg");
    for (const n of [0, 2, 3, 10, 30]) expect(readImageInfo(jpg.subarray(0, n)), `jpg ${n}`).toBeNull();
  });

  it("rejects a PNG whose first chunk is not IHDR and zero sizes", () => {
    const png = Buffer.from(makePng(100, 100));
    png.write("XXXX", 12, "latin1");
    expect(readImageInfo(png)).toBeNull();
    expect(readImageInfo(makePng(0, 10))).toBeNull();
  });

  it("returns whatever the header says for sizes outside the logo limits (the limits are checked by the caller)", () => {
    expect(readImageInfo(makePng(5000, 40))).toMatchObject({ width: 5000, height: 40 });
  });
});

describe("fitLogo", () => {
  it("keeps the proportions inside the box", () => {
    expect(fitLogo({ width: 600, height: 200 }, 180, 40)).toEqual({ width: 120, height: 40 });
    expect(fitLogo({ width: 2000, height: 100 }, 180, 40)).toEqual({ width: 180, height: 9 });
  });
});
