# kiro2api

将 Kiro AI 服务转换为 OpenAI 兼容 API 的代理服务器。支持流式响应、工具调用和多种认证方式。

## 功能特性

- ✅ OpenAI 兼容的 API 接口
- ✅ 支持流式响应（Server-Sent Events）
- ✅ 支持工具调用（Function Calling）
- ✅ 支持推理内容（Reasoning Content）
- ✅ 多种认证方式（Social OAuth、Builder ID）
- ✅ 自动 Token 刷新
- ✅ 代理支持
- ✅ 完整的 TypeScript 类型支持
- ✅ **Cloudflared 内网穿透**（新功能）- 让本地服务可从公网访问

## 系统要求

- Node.js >= 24.0.0
- npm 或其他包管理器

## 快速开始

### 1. 克隆项目

```bash
git clone <repository-url>
cd kiro2api
```

### 2. 安装依赖

```bash
npm install
```

### 3. 配置环境变量

复制示例配置文件：

```bash
cp .env.example .env
```

编辑 `.env` 文件，配置必要的参数：

```env
# 服务器配置
HOST=127.0.0.1
PORT=3000

# API 密钥（用于客户端访问 /v1/* 接口）
API_KEY=your-secure-api-key

# 管理员令牌（用于访问 /admin/* 接口）
ADMIN_TOKEN=your-secure-admin-token

# 日志级别：debug | info | warn | error
LOG_LEVEL=info

# Kiro 数据目录（存储凭证等）
KIRO_DATA_DIR=.kiro2api

# Kiro 凭证文件路径（可选，如果不设置则使用默认路径）
# KIRO_CREDENTIAL_FILE=C:\Users\YourName\.aws\sso\cache\kiro-auth-token.json

# Base64 编码的凭证（可选，用于无文件系统环境）
# KIRO_CREDENTIAL_BASE64=

# 代理配置（可选，如果需要通过代理访问 Kiro）
# KIRO_PROXY_URL=http://127.0.0.1:7890

# Kiro 区域
KIRO_REGION=us-east-1

# Builder ID 认证起始 URL
KIRO_START_URL=https://view.awsapps.com/start

# OAuth 回调端口范围
KIRO_CALLBACK_PORT_START=19876
KIRO_CALLBACK_PORT_END=19880

# 请求超时配置（毫秒）
REQUEST_TIMEOUT_MS=120000
TOKEN_REFRESH_TIMEOUT_MS=15000

# 重试配置
RETRY_BASE_DELAY_MS=1000
MAX_NETWORK_RETRIES=2
```

### 4. 认证配置

在启动服务器之前，需要先配置 Kiro 认证。有两种认证方式：

#### 方式 A：Social OAuth 认证（推荐）

使用 Google 或 GitHub 账号登录：

```bash
# 使用 Google 账号
npm run cli -- auth social --provider google

# 或使用 GitHub 账号
npm run cli -- auth social --provider github
```

命令会返回一个包含 `authUrl` 的 JSON 响应，在浏览器中打开该 URL 完成认证。

#### 方式 B：Builder ID 认证

```bash
npm run cli -- auth builder-id --start-url https://view.awsapps.com/start
```

同样会返回认证 URL，在浏览器中完成认证流程。

#### 验证认证状态

```bash
npm run cli -- doctor
```

该命令会显示当前配置和凭证状态，包括：
- 服务器配置
- 当前凭证信息
- 可用的模型列表

### 5. 启动服务器

#### 开发模式（带热重载）

```bash
npm run dev
```

#### 生产模式

先构建项目：

```bash
npm run build
```

然后启动：

```bash
npm start
```

#### Windows 快速启动（推荐）

双击运行 `start-ui.bat` 文件，会自动启动服务器并打开管理界面。

服务器启动后会显示：

```
[INFO] kiro2api listening on http://127.0.0.1:3000
[INFO] OpenAI endpoints: /v1/models, /v1/chat/completions, /v1/responses
[INFO] Admin endpoints: /admin/auth/kiro/social/start, ...
```

### 6. （可选）配置 Cloudflared 内网穿透

如果你想让本地服务可以从公网访问（例如：远程测试、分享给团队），可以启用 Cloudflared 功能。

**快速配置：**

1. 安装 cloudflared：
   ```bash
   # Windows
   winget install --id Cloudflare.cloudflared
   
   # macOS
   brew install cloudflare/cloudflare/cloudflared
   
   # Linux
   wget https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64.deb
   sudo dpkg -i cloudflared-linux-amd64.deb
   ```

2. 获取 Cloudflare Tunnel Token：
   - 访问 https://one.dash.cloudflare.com/
   - 创建隧道并复制 Token

3. 在 `.env` 中添加配置：
   ```bash
   CLOUDFLARED_ENABLED=true
   CLOUDFLARED_TOKEN=eyJhIjoixxxxxxxx
   CLOUDFLARED_AUTO_START=true
   ```

4. 重启服务，会自动生成公网访问地址

**详细配置请查看：** [快速开始-Cloudflared.md](./快速开始-Cloudflared.md) 或 [CLOUDFLARED配置说明.md](./CLOUDFLARED配置说明.md)

### 7. 访问管理界面

服务器启动后，在浏览器中打开：

```
http://localhost:3000
```

或者使用快速启动脚本（Windows）：

```bash
# 双击运行
start-ui.bat
```

**Web 管理界面功能：**

- 📊 **系统状态监控** - 实时查看服务器和认证状态
- 💳 **使用额度查看** - 查看剩余 Credits 和试用期限
- 🔐 **可视化认证** - 通过界面完成 OAuth 认证流程
- 🧪 **API 测试工具** - 在线测试聊天补全功能
- 🤖 **模型列表** - 查看所有可用的 AI 模型
- 🌐 **Cloudflared 控制** - 启动/停止内网穿透隧道

### 8. 命令行测试（可选）

如果你更喜欢使用命令行，也可以通过 curl 测试：

#### 检查健康状态

```bash
curl http://localhost:3000/health
```

#### 获取可用模型列表

```bash
curl http://localhost:3000/v1/models \
  -H "Authorization: Bearer your-secure-api-key"
```

#### 发送聊天请求

```bash
curl http://localhost:3000/v1/chat/completions \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer your-secure-api-key" \
  -d '{
    "model": "claude-sonnet-4-5",
    "messages": [
      {
        "role": "user",
        "content": "你好，请介绍一下你自己"
      }
    ]
  }'
```

#### 流式响应

```bash
curl http://localhost:3000/v1/chat/completions \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer your-secure-api-key" \
  -d '{
    "model": "claude-sonnet-4-5",
    "messages": [
      {
        "role": "user",
        "content": "写一个快速排序的 Python 实现"
      }
    ],
    "stream": true
  }'
```

## API 接口文档

### OpenAI 兼容接口

#### `GET /v1/models`

获取可用的模型列表。

**请求头：**
- `Authorization: Bearer <API_KEY>`

**响应示例：**
```json
{
  "object": "list",
  "data": [
    {
      "id": "claude-sonnet-4-5",
      "object": "model",
      "created": 1234567890,
      "owned_by": "kiro"
    }
  ]
}
```

#### `POST /v1/chat/completions`

创建聊天补全。

**请求头：**
- `Authorization: Bearer <API_KEY>`
- `Content-Type: application/json`

**请求体：**
```json
{
  "model": "claude-sonnet-4-5",
  "messages": [
    {
      "role": "user",
      "content": "Hello!"
    }
  ],
  "stream": false,
  "temperature": 1.0,
  "max_tokens": 4096,
  "tools": []
}
```

**支持的模型：**

Claude 系列：
- `claude-haiku-4-5` (200K tokens)
- `claude-sonnet-4-5` (200K tokens)
- `claude-sonnet-4-6` (200K tokens)
- `claude-opus-4-5` (1M tokens)
- `claude-opus-4-6` (1M tokens)
- `claude-sonnet-4-5-20250929`
- `claude-sonnet-4-20250514`
- `claude-3-7-sonnet-20250219`

DeepSeek 系列：
- `deepseek-v3-2` (128K tokens) - 0.25x Credit

MiniMax 系列：
- `minimax-m2-5` (128K tokens) - 0.25x Credit
- `minimax-m2-1` (128K tokens) - 0.15x Credit

GLM 系列：
- `glm-5` (128K tokens) - 0.5x Credit

Qwen 系列：
- `qwen3-coder-next` (128K tokens) - 0.05x Credit

#### `POST /v1/responses`

创建响应（支持推理内容）。

**请求体：**
```json
{
  "model": "claude-sonnet-4-5",
  "messages": [...],
  "stream": false,
  "thinking": true
}
```

### 管理接口

所有管理接口需要使用 `ADMIN_TOKEN` 认证。

**请求头：**
- `Authorization: Bearer <ADMIN_TOKEN>` 或
- `X-Admin-Token: <ADMIN_TOKEN>`

#### `POST /admin/auth/kiro/social/start`

启动 Social OAuth 认证流程。

**请求体：**
```json
{
  "provider": "Google"
}
```

#### `POST /admin/auth/kiro/builder-id/start`

启动 Builder ID 认证流程。

**请求体：**
```json
{
  "startUrl": "https://view.awsapps.com/start"
}
```

#### `GET /admin/auth/tasks/:taskId`

查询认证任务状态。

#### `GET /admin/credentials/current`

获取当前凭证信息。

#### `POST /admin/credentials/refresh`

刷新当前凭证。

#### `GET /admin/usage`

获取使用额度信息。

#### `POST /admin/cloudflared/start`

启动 Cloudflared 隧道。

#### `POST /admin/cloudflared/stop`

停止 Cloudflared 隧道。

#### `GET /admin/cloudflared/status`

获取 Cloudflared 隧道状态。

## Cloudflared 内网穿透

Kiro2API 支持通过 Cloudflared 将本地服务暴露到公网，无需公网 IP 或端口映射。

### 使用场景

- 🌍 远程访问本地开发环境
- 👥 分享 API 给团队成员测试
- 📱 在移动设备上测试
- 🔗 集成到 Webhook 服务

### 快速开始

查看详细文档：
- [快速开始指南](./快速开始-Cloudflared.md) - 三步快速配置
- [完整配置说明](./CLOUDFLARED配置说明.md) - 详细配置选项和故障排查

### 基本配置

```bash
# .env 文件
CLOUDFLARED_ENABLED=true
CLOUDFLARED_MODE=named
CLOUDFLARED_TOKEN=your-cloudflare-tunnel-token
CLOUDFLARED_AUTO_START=true
```

启动后会自动生成公网 HTTPS 地址，例如：
```
https://abc-xyz-123.trycloudflare.com
```

### 管理界面控制

在 Web 管理界面中，可以：
- 查看隧道状态和公网 URL
- 一键启动/停止隧道
- 复制公网地址
- 查看使用说明

## CLI 命令

### 认证管理

```bash
# Social OAuth 认证
npm run cli -- auth social [--provider google|github]

# Builder ID 认证
npm run cli -- auth builder-id [--start-url <url>]

# 刷新凭证
npm run cli -- auth refresh
```

### 诊断工具

```bash
# 检查配置和凭证状态
npm run cli -- doctor
```

## 开发指南

### 项目结构

```
kiro2api/
├── src/
│   ├── admin/          # 管理接口处理器
│   ├── credentials/    # 凭证存储管理
│   ├── kiro/          # Kiro 客户端实现
│   ├── oauth/         # OAuth 认证服务
│   ├── openai/        # OpenAI 格式转换
│   ├── utils/         # 工具函数
│   ├── cli.ts         # CLI 入口
│   ├── server.ts      # HTTP 服务器
│   ├── config.ts      # 配置加载
│   └── index.ts       # 主入口
├── tests/             # 测试文件
├── dist/              # 编译输出
└── .env               # 环境配置
```

### 运行测试

```bash
npm test
```

### 构建项目

```bash
npm run build
```

## 常见问题

### 1. 认证失败

**问题：** 运行 `auth` 命令后无法完成认证。

**解决方案：**
- 确保浏览器能访问认证 URL
- 检查回调端口（19876-19880）是否被占用
- 查看日志文件 `.kiro2api-server.log` 和 `.kiro2api-server.err.log`

### 2. 代理配置

**问题：** 无法连接到 Kiro 服务。

**解决方案：**
- 如果在国内或需要代理，设置 `KIRO_PROXY_URL`
- 确保代理服务器正常运行
- 检查代理是否支持 HTTPS

### 3. Token 过期

**问题：** API 返回 401 错误。

**解决方案：**
```bash
# 手动刷新凭证
npm run cli -- auth refresh

# 或重新认证
npm run cli -- auth social
```

### 4. 流式响应截断

**问题：** 流式响应中途断开。

**解决方案：**
- 增加 `REQUEST_TIMEOUT_MS` 值
- 检查网络连接稳定性
- 查看服务器日志排查错误

## 环境变量完整列表

| 变量名 | 默认值 | 说明 |
|--------|--------|------|
| `HOST` | `127.0.0.1` | 服务器监听地址 |
| `PORT` | `3000` | 服务器监听端口 |
| `API_KEY` | `dev-api-key` | API 访问密钥 |
| `ADMIN_TOKEN` | `dev-admin-token` | 管理接口令牌 |
| `LOG_LEVEL` | `info` | 日志级别 |
| `KIRO_DATA_DIR` | `.kiro2api` | 数据目录 |
| `KIRO_CREDENTIAL_FILE` | - | 凭证文件路径 |
| `KIRO_CREDENTIAL_BASE64` | - | Base64 编码的凭证 |
| `KIRO_PROXY_URL` | - | 代理服务器 URL |
| `KIRO_REGION` | `us-east-1` | Kiro 服务区域 |
| `KIRO_START_URL` | `https://view.awsapps.com/start` | Builder ID 起始 URL |
| `KIRO_CALLBACK_PORT_START` | `19876` | OAuth 回调起始端口 |
| `KIRO_CALLBACK_PORT_END` | `19880` | OAuth 回调结束端口 |
| `REQUEST_TIMEOUT_MS` | `120000` | 请求超时时间 |
| `TOKEN_REFRESH_TIMEOUT_MS` | `15000` | Token 刷新超时 |
| `RETRY_BASE_DELAY_MS` | `1000` | 重试基础延迟 |
| `MAX_NETWORK_RETRIES` | `2` | 最大网络重试次数 |
| `CLOUDFLARED_ENABLED` | `false` | 是否启用 Cloudflared |
| `CLOUDFLARED_MODE` | `named` | 隧道模式（named/quick） |
| `CLOUDFLARED_TOKEN` | - | Cloudflare Tunnel Token |
| `CLOUDFLARED_PATH` | `cloudflared` | cloudflared 可执行文件路径 |
| `CLOUDFLARED_AUTO_START` | `false` | 是否自动启动隧道 |
| `CLOUDFLARED_LOG_LEVEL` | `info` | Cloudflared 日志级别 |

## 许可证

本项目为私有项目。

## 贡献

欢迎提交 Issue 和 Pull Request。
