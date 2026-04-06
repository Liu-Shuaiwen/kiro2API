import { createRuntime } from "./server.js";

const runtime = createRuntime();
runtime.server.listen(runtime.config.port, runtime.config.host, () => {
  runtime.logger.info(`kiro2api listening on http://${runtime.config.host}:${runtime.config.port}`);
  runtime.logger.info(`OpenAI endpoints: /v1/models, /v1/chat/completions, /v1/responses`);
  runtime.logger.info(`Admin endpoints: /admin/auth/kiro/social/start, /admin/auth/kiro/builder-id/start, /admin/auth/tasks/:taskId, /admin/credentials/current, /admin/credentials/refresh`);
});
