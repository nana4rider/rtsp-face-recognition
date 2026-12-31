import env from "@/env";
import logger from "@/logger";
import { blobToBuffer, bufferToBlob } from "@/util/dataTransformUtil";

export default async function detectFace(
  imageBuffer: Buffer,
): Promise<Buffer | undefined> {
  const reqBlob = bufferToBlob(imageBuffer);
  const formData = new FormData();
  formData.append("minSize", env.FACE_DETECTOR_MIN_SIZE.toString());
  if (env.FACE_DETECTOR_MAX_SIZE !== undefined) {
    formData.append("maxSize", env.FACE_DETECTOR_MAX_SIZE.toString());
  }
  formData.append("padding", env.FACE_DETECTOR_PADDING.toString());
  formData.append("file", reqBlob, "image.jpg");

  const response = await fetch(`${env.FACE_DETECTOR_API_URL}/detect`, {
    method: "POST",
    body: formData,
  });

  if (!response.ok) {
    /* v8 ignore if -- @preserve */
    if (logger.isDebugEnabled()) {
      const json = (await response.json()) as { error: string };
      logger.debug(`response: ${json.error}`);
    }
    return undefined;
  }

  return blobToBuffer(await response.blob());
}
