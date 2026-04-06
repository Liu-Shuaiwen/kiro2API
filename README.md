# kiro2api

Kiro-only OpenAI-compatible proxy.

## Endpoints

- `GET /v1/models`
- `POST /v1/chat/completions`
- `POST /v1/responses`
- `POST /admin/auth/kiro/social/start`
- `POST /admin/auth/kiro/builder-id/start`
- `GET /admin/auth/tasks/:taskId`
- `GET /admin/credentials/current`
- `POST /admin/credentials/refresh`

## Commands

- `npm run dev`
- `npm run build`
- `npm run cli -- auth social`
- `npm run cli -- auth builder-id`
- `npm run cli -- auth refresh`
- `npm run cli -- doctor`
