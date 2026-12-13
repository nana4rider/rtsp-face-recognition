import env from "@/env";
import logger from "@/logger";
import { blobToBuffer, bufferToBlob } from "@/util/dataTransformUtil";

export async function detectFace(
  imageBuffer: Buffer,
): Promise<Buffer | undefined> {
  const reqBlob = bufferToBlob(imageBuffer);
  const formData = new FormData();
  formData.append("minSize", env.DETECT_MIN_SIZE.toString());
  if (env.DETECT_MAX_SIZE !== undefined) {
    formData.append("maxSize", env.DETECT_MAX_SIZE.toString());
  }
  formData.append("padding", env.DETECT_PADDING.toString());
  formData.append("file", reqBlob, "image.jpg");

  const response = await fetch(`${env.FACE_DETECTOR_API}/detect`, {
    method: "POST",
    body: formData,
  });

  if (!response.ok) {
    /* v8 ignore if -- @preserve */
    if (logger.isDebugEnabled()) {
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      const json: { error: string } = await response.json();
      logger.debug(`response: ${json.error}`);
    }
    return undefined;
  }

  return blobToBuffer(await response.blob());
}

export async function checkFaceDetectorHealth(): Promise<void> {
  const response = await fetch(`${env.FACE_DETECTOR_API}/health`);
  if (!response.ok) {
    throw new Error(
      `Face detector health check failed: HTTP ${response.status}`,
    );
  }
  logger.info("[Face detector] Health check passed");
}
