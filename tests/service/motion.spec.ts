import env from "@/env";
import { decodeMotionFrame, hasMotion } from "@/service/motion";
import sharp from "sharp";
import type { Writable } from "type-fest";

const writableEnv: Writable<typeof env> = env;

function frame(width: number, height: number, value = 0) {
  return {
    data: Buffer.alloc(width * height * 3, value),
    width,
    height,
    channels: 3,
  };
}

describe("motion detection", () => {
  beforeEach(() => {
    writableEnv.MOTION_SAMPLE_INTERVAL = 4;
    writableEnv.MOTION_PIXEL_DIFF_THRESHOLD = 40;
    writableEnv.MOTION_CHANGED_PIXEL_PERCENT = 1;
  });

  test("decodes JPEG into raw RGB pixels", async () => {
    const jpeg = await sharp({
      create: {
        width: 8,
        height: 6,
        channels: 3,
        background: "#123456",
      },
    })
      .jpeg()
      .toBuffer();

    const result = await decodeMotionFrame(jpeg);

    expect(result).toMatchObject({ width: 8, height: 6, channels: 3 });
    expect(result.data).toHaveLength(8 * 6 * 3);
  });

  test("does not detect identical frames", () => {
    expect(hasMotion(frame(40, 40), frame(40, 40))).toBe(false);
  });

  test("requires the changed sample percentage to be strictly above the limit", () => {
    const previous = frame(40, 40);
    const current = frame(40, 40);
    current.data[0] = 41;

    expect(hasMotion(previous, current)).toBe(false);
  });

  test("detects motion when changed samples exceed the limit", () => {
    const previous = frame(40, 40);
    const current = frame(40, 40);
    current.data[0] = 41;
    current.data[(4 * 40 + 4) * 3] = 41;

    expect(hasMotion(previous, current)).toBe(true);
  });

  test.each([
    ["width", frame(44, 40)],
    ["height", frame(40, 44)],
    ["channels", { ...frame(40, 40), channels: 4 }],
  ])("ignores frames with different %s", (_name, current) => {
    expect(hasMotion(frame(40, 40), current)).toBe(false);
  });

  test("clamps a zero sample interval to one pixel", () => {
    writableEnv.MOTION_SAMPLE_INTERVAL = 0;
    const previous = frame(1, 1);
    const current = frame(1, 1);
    current.data[0] = 41;
    writableEnv.MOTION_CHANGED_PIXEL_PERCENT = 0;

    expect(hasMotion(previous, current)).toBe(true);
  });
});
