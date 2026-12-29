import env from "@/env";
import logger from "@/logger";
import sharp from "sharp";

export interface MotionFrame {
  data: Buffer;
  width: number;
  height: number;
  channels: number;
}

export async function decodeMotionFrame(
  imageBuffer: Buffer,
): Promise<MotionFrame> {
  const { data, info } = await sharp(imageBuffer)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return {
    data,
    width: info.width,
    height: info.height,
    channels: info.channels,
  };
}

export function getChangedPixelPercent(
  previous: MotionFrame,
  current: MotionFrame,
) {
  if (
    previous.width !== current.width ||
    previous.height !== current.height ||
    previous.channels !== current.channels
  ) {
    return 0;
  }

  const sampleInterval = Math.max(1, Math.floor(env.MOTION_SAMPLE_INTERVAL));
  const pixelDiffThreshold = env.MOTION_PIXEL_DIFF_THRESHOLD;
  let sampleCount = 0;
  let changedPixelCount = 0;

  for (let y = 0; y < current.height; y += sampleInterval) {
    for (let x = 0; x < current.width; x += sampleInterval) {
      const index = (y * current.width + x) * current.channels;
      let maxChannelDiff = 0;
      for (let channel = 0; channel < 3; channel++) {
        maxChannelDiff = Math.max(
          maxChannelDiff,
          Math.abs(
            current.data[index + channel] - previous.data[index + channel],
          ),
        );
      }
      sampleCount++;
      if (maxChannelDiff > pixelDiffThreshold) changedPixelCount++;
    }
  }

  return (changedPixelCount / sampleCount) * 100;
}

export function hasMotion(previous: MotionFrame, current: MotionFrame) {
  const changedPixelPercent = getChangedPixelPercent(previous, current);
  if (changedPixelPercent <= env.MOTION_CHANGED_PIXEL_PERCENT) return false;

  logger.info(`[Motion] Detected: ${changedPixelPercent.toFixed(2)}%`);
  return true;
}
