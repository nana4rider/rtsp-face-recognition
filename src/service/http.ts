import env from "@/env";
import logger from "@/logger";
import { createServer } from "node:http";

export default async function initializeHttpServer() {
  const server = createServer((request, response) => {
    if (request.method !== "GET" || request.url !== "/health") {
      response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      response.end("Not Found");
      return;
    }

    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(
      JSON.stringify({
        status: "ok",
        uptime: process.uptime(),
        timestamp: Date.now(),
      }),
    );
  });

  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error) => reject(error);
    server.once("error", onError);
    server.listen(env.PORT, "0.0.0.0", () => {
      server.off("error", onError);
      resolve();
    });
  });
  logger.info(`[HTTP] listen port: ${env.PORT}`);

  return server;
}
