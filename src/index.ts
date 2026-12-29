import logger from "@/logger";
import initializeHttpServer from "@/service/http";
import * as rtsp from "@/service/rtsp";
import { promisify } from "node:util";

async function main() {
  rtsp.startStream();
  const http = await initializeHttpServer();

  const handleShutdown = async () => {
    logger.info("shutdown");
    await promisify(http.close.bind(http))();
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
