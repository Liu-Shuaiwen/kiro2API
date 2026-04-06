import { ProxyAgent, type Dispatcher } from "undici";
import { Logger } from "../logger.js";

const CACHE = new Map<string, Dispatcher>();

type ProxyableRequestInit = RequestInit & { dispatcher?: Dispatcher };

export function getProxyDispatcher(proxyUrl: string | undefined, logger?: Logger): Dispatcher | undefined {
  if (!proxyUrl) {
    return undefined;
  }
  const existing = CACHE.get(proxyUrl);
  if (existing) {
    return existing;
  }
  const dispatcher = new ProxyAgent(proxyUrl);
  CACHE.set(proxyUrl, dispatcher);
  logger?.info(`Using outbound proxy for Kiro requests: ${proxyUrl}`);
  return dispatcher;
}

export function withProxy(init: RequestInit, dispatcher: Dispatcher | undefined): ProxyableRequestInit {
  if (!dispatcher) {
    return init;
  }
  return { ...(init as object), dispatcher } as ProxyableRequestInit;
}
