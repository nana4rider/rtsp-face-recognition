import env from "@/env";
import logger from "@/logger";
import {
  RekognitionClient,
  SearchUsersByImageCommand,
} from "@aws-sdk/client-rekognition";

const rekognition = new RekognitionClient();

export type RecognizeResult =
  | { status: "matched"; userId: string; similarity: number }
  | { status: "below_threshold"; userId: string; similarity: number }
  | { status: "not_found" };

export default async function recognizeFace(
  imageBuffer: Buffer,
): Promise<RecognizeResult> {
  logger.info("[Rekognition] Starting face recognition...");

  const command = new SearchUsersByImageCommand({
    CollectionId: env.AWS_REKOGNITION_COLLECTION_ID,
    Image: { Bytes: imageBuffer },
    MaxUsers: 1,
  });

  const result = await rekognition.send(command);

  const { UserMatches: matches } = result;

  const user = matches ? matches.shift() : undefined;
  const similarity = user?.Similarity;
  if (!user?.User?.UserId || similarity === undefined) {
    logger.info("[Recognition] No matching user found");
    return { status: "not_found" };
  }

  if (env.FACE_MATCH_THRESHOLD && env.FACE_MATCH_THRESHOLD > similarity) {
    logger.info(
      `[Recognition] Similarity below threshold: userId=${user.User.UserId}, similarity=${similarity}`,
    );
    return { status: "below_threshold", userId: user.User.UserId, similarity };
  }

  logger.info(
    `[Recognition] Matched: userId=${user.User.UserId}, similarity=${similarity}`,
  );
  return {
    status: "matched",
    userId: user.User.UserId,
    similarity,
  };
}
