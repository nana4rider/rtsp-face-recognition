import logger from "@/logger";
import { checkFaceDetectorHealth } from "@/service/face/detect";
import initializeHttpServer from "@/service/http";
import * as rtsp from "@/service/rtsp";

async function main() {
  await checkFaceDetectorHealth();
  rtsp.startStream();
  const http = await initializeHttpServer();

  const handleShutdown = async () => {
    logger.info("shutdown");
    await http.close();
    await rtsp.stopStream();
    process.exit(0);
  };

  process.on("SIGINT", () => void handleShutdown());
  process.on("SIGTERM", () => void handleShutdown());
}

try {
  await main();
} catch (err) {
  logger.error("main() error:", err);
  process.exit(1);
}
