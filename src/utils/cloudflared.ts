import { spawn, type ChildProcess } from "node:child_process";
import type { Logger } from "../logger.js";
import type { CloudflaredConfig, CloudflaredStatus } from "../types.js";
import { AppError } from "../errors.js";

export class CloudflaredService {
  private process: ChildProcess | null = null;
  private status: CloudflaredStatus = { running: false };
  private outputBuffer: string = "";

  constructor(
    private config: CloudflaredConfig,
    private localPort: number,
    private logger: Logger,
  ) {}

  async start(): Promise<CloudflaredStatus> {
    if (this.process) {
      this.logger.warn("Cloudflared is already running");
      return this.status;
    }

    if (!this.config.enabled) {
      throw new AppError(400, "cloudflared_disabled", "Cloudflared is not enabled in configuration");
    }

    if (this.config.mode === "named" && !this.config.token) {
      throw new AppError(400, "missing_token", "CLOUDFLARED_TOKEN is required for named tunnel mode");
    }

    this.logger.info(`Starting Cloudflared in ${this.config.mode} mode...`);

    const args = this.buildArgs();
    
    try {
      this.process = spawn(this.config.path || "cloudflared", args, {
        stdio: ["ignore", "pipe", "pipe"],
        shell: false,
        env: {
          ...process.env,
          // Clear proxy settings for cloudflared to avoid connection issues
          HTTP_PROXY: "",
          HTTPS_PROXY: "",
          http_proxy: "",
          https_proxy: "",
        },
      });

      this.status = {
        running: true,
        mode: this.config.mode,
        startedAt: new Date().toISOString(),
      };

      this.setupProcessHandlers();
      
      // Wait for URL to be extracted from output
      const url = await this.waitForUrl();
      this.status.url = url;
      
      this.logger.info(`Cloudflared tunnel started: ${url}`);
      
      return this.status;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to start Cloudflared: ${message}`);
      this.status = {
        running: false,
        error: message,
      };
      throw new AppError(500, "cloudflared_start_failed", message);
    }
  }

  async stop(): Promise<void> {
    if (!this.process) {
      this.logger.warn("Cloudflared is not running");
      return;
    }

    this.logger.info("Stopping Cloudflared...");

    return new Promise((resolve) => {
      if (!this.process) {
        resolve();
        return;
      }

      this.process.once("exit", () => {
        this.process = null;
        this.status = { running: false };
        this.outputBuffer = "";
        this.logger.info("Cloudflared stopped");
        resolve();
      });

      this.process.kill("SIGTERM");

      // Force kill after 5 seconds
      setTimeout(() => {
        if (this.process) {
          this.process.kill("SIGKILL");
        }
      }, 5000);
    });
  }

  getStatus(): CloudflaredStatus {
    return { ...this.status };
  }

  isRunning(): boolean {
    return this.status.running && this.process !== null;
  }

  private buildArgs(): string[] {
    const args = ["tunnel"];

    if (this.config.mode === "named") {
      args.push("run");
      args.push("--token", this.config.token!);
    } else {
      // Quick tunnel mode
      args.push("--url", `http://127.0.0.1:${this.localPort}`);
    }

    // Set log level
    if (this.config.logLevel) {
      args.push("--loglevel", this.config.logLevel);
    }

    return args;
  }

  private setupProcessHandlers(): void {
    if (!this.process) return;

    this.process.stdout?.on("data", (data: Buffer) => {
      const output = data.toString();
      this.outputBuffer += output;
      this.logger.info(`[Cloudflared stdout] ${output.trim()}`);
    });

    this.process.stderr?.on("data", (data: Buffer) => {
      const output = data.toString();
      this.outputBuffer += output;
      this.logger.info(`[Cloudflared stderr] ${output.trim()}`);
    });

    this.process.on("error", (error) => {
      this.logger.error(`Cloudflared process error: ${error.message}`);
      this.status = {
        running: false,
        error: error.message,
      };
    });

    this.process.on("exit", (code, signal) => {
      this.logger.info(`Cloudflared exited with code ${code}, signal ${signal}`);
      this.process = null;
      this.status = {
        running: false,
        error: code !== 0 ? `Process exited with code ${code}` : undefined,
      };
    });
  }

  private async waitForUrl(timeoutMs: number = 30000): Promise<string> {
    const startTime = Date.now();

    return new Promise((resolve, reject) => {
      const checkInterval = setInterval(() => {
        // Check for quick tunnel URL in the "Your quick Tunnel has been created" message
        // This pattern matches URLs like: https://fire-barnes-albuquerque-markers.trycloudflare.com
        // But excludes https://api.trycloudflare.com (which appears in error messages)
        const quickTunnelMatch = this.outputBuffer.match(/Your quick Tunnel has been created.*?\n.*?(https:\/\/[a-zA-Z0-9-]+\.trycloudflare\.com)/s);
        if (quickTunnelMatch && quickTunnelMatch[1]) {
          clearInterval(checkInterval);
          resolve(quickTunnelMatch[1]);
          return;
        }

        // Fallback: match any trycloudflare.com URL that's NOT api.trycloudflare.com
        const urlMatch = this.outputBuffer.match(/https:\/\/(?!api\.)[a-zA-Z0-9-]+\.trycloudflare\.com/);
        if (urlMatch) {
          clearInterval(checkInterval);
          resolve(urlMatch[0]);
          return;
        }

        // Check for named tunnel URL patterns
        const namedUrlMatch = this.outputBuffer.match(/https:\/\/[a-zA-Z0-9-]+\.[a-zA-Z0-9.-]+/);
        if (namedUrlMatch && this.config.mode === "named") {
          clearInterval(checkInterval);
          resolve(namedUrlMatch[0]);
          return;
        }

        // Check timeout
        if (Date.now() - startTime > timeoutMs) {
          clearInterval(checkInterval);
          reject(new Error("Timeout waiting for Cloudflared URL"));
        }

        // Check if process died
        if (!this.process || this.process.exitCode !== null) {
          clearInterval(checkInterval);
          reject(new Error("Cloudflared process terminated before URL was available"));
        }
      }, 100);
    });
  }
}
