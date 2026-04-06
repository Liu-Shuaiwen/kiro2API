import { createRuntime } from "./server.js";

const runtime = createRuntime();

// Graceful shutdown handler
const shutdown = async () => {
  runtime.logger.info("Shutting down...");
  
  if (runtime.cloudflaredService?.isRunning()) {
    await runtime.cloudflaredService.stop();
  }
  
  runtime.server.close(() => {
    runtime.logger.info("Server closed");
    process.exit(0);
  });
  
  // Force exit after 10 seconds
  setTimeout(() => {
    runtime.logger.error("Forced shutdown after timeout");
    process.exit(1);
  }, 10000);
};

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

runtime.server.listen(runtime.config.port, runtime.config.host, async () => {
  runtime.logger.info(`kiro2api listening on http://${runtime.config.host}:${runtime.config.port}`);
  runtime.logger.info(`OpenAI endpoints: /v1/models, /v1/chat/completions, /v1/responses`);
  runtime.logger.info(`Admin endpoints: /admin/auth/kiro/social/start, /admin/auth/kiro/builder-id/start, /admin/auth/tasks/:taskId, /admin/credentials/current, /admin/credentials/refresh`);
  
  // Auto-start Cloudflared if enabled
  if (runtime.config.cloudflared.enabled && runtime.config.cloudflared.autoStart && runtime.cloudflaredService) {
    try {
      runtime.logger.info("Auto-starting Cloudflared tunnel...");
      const status = await runtime.cloudflaredService.start();
      runtime.logger.info(`Cloudflared tunnel is ready: ${status.url}`);
      runtime.logger.info(`You can access your service from anywhere using: ${status.url}`);
    } catch (error) {
      runtime.logger.error(`Failed to auto-start Cloudflared: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
});
