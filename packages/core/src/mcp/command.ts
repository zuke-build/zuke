// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * The `zuke mcp` reserved command: run an MCP server over the build, on stdio
 * (the default) or over HTTP (`--http <host:port>`).
 *
 * @module
 */

import process from "node:process";
import type { Build } from "../build.ts";
import { isLoopbackHost } from "../http.ts";
import { defaultReadEnv, messageOf } from "../internal.ts";
import { absolutePath } from "../path.ts";
import { findConfigDir, pathExists } from "../config.ts";
import { defaultStateHost, type StateStore } from "../state/store.ts";
import { resolveStateStore } from "../state/resolve.ts";
import type { BuildRegistry } from "../registry/registry.ts";
import { resolveBuildRegistry } from "../registry/resolve.ts";
import type { AwaitedWriter } from "../stdio.ts";
import {
  type JsonRpcResponse,
  type McpRequestContext,
  serveStdio,
} from "./jsonrpc.ts";
import { serveHttp } from "./http.ts";
import {
  metadataDocument,
  type ProtectedResourceSettings,
} from "./resource_metadata.ts";
import {
  authenticatorFromHook,
  type McpAuthenticator,
  type ResolvedIdentity,
} from "./auth.ts";
import { McpServer, type McpServerOptions } from "./server.ts";
import { RegistryMcpServer, type RegistryRunner } from "./registry_server.ts";
import { cliReporter } from "../reporter.ts";

/** A thing that answers MCP messages — either server flavour drives a transport. */
interface McpHandler {
  /**
   * Handle one parsed JSON-RPC message with its per-request context (headers on
   * HTTP; empty on stdio), or return `null` for a notification.
   */
  handleMessage(
    message: unknown,
    ctx?: McpRequestContext,
    identity?: ResolvedIdentity,
  ): Promise<JsonRpcResponse | null>;
  /**
   * Whether messages may be handled concurrently. The registry server sets this
   * (each run is its own subprocess); the single-build server leaves it unset so
   * the HTTP transport serialises its handling.
   */
  readonly concurrent?: boolean;
  /**
   * Which messages a serialising transport handles outside its queue (see
   * {@link "./http.ts".HttpTransportOptions.unqueued}). The single-build server
   * sets this for `wait_run`.
   */
  unqueued?(message: unknown): boolean;
}

/** A parsed `--http` bind address. */
export interface HttpAddress {
  /** The hostname/address to bind. */
  host: string;
  /** The TCP port to bind. */
  port: number;
}

/** Options for {@link serveMcp}. */
export interface ServeMcpOptions extends McpServerOptions {
  /**
   * Serve the whole {@link "../registry/registry.ts".BuildRegistry} (dynamic
   * pipeline discovery) instead of the single launched build. When set, the
   * server exposes each registered pipeline's targets, re-read live. Tests inject
   * a registry here; the CLI sets {@link useRegistry} and the registry is
   * resolved from the environment / build override / default `.zuke/builds`.
   */
  registry?: BuildRegistry;
  /** Resolve a {@link BuildRegistry} and serve it (the `--registry` CLI flag). */
  useRegistry?: boolean;
  /** Spawns a registered build in registry mode; injectable for tests. */
  runner?: RegistryRunner;
  /** Cap on concurrent run-tool spawns in registry mode (`--max-concurrent-runs`). */
  maxConcurrentRuns?: number;
  /** The message stream to read (defaults to stdin); injectable for tests. */
  input?: ReadableStream<Uint8Array>;
  /** The sink to write responses to (defaults to stdout); injectable for tests. */
  output?: AwaitedWriter;
  /** Suppress the stderr startup banner (used by tests). */
  quiet?: boolean;
  /** Serve over HTTP on this address instead of stdio. */
  http?: HttpAddress;
  /** Bearer token for the HTTP transport (defaults to `ZUKE_MCP_TOKEN`). */
  token?: string;
  /**
   * Extra origins allowed to call the HTTP transport (the `--allowed-origin`
   * flag, repeatable). When set, a request's `Origin` — if present — must match
   * one of these exactly; when unset, the default applies (loopback origins only
   * on a loopback bind). See {@link "./http.ts".HttpTransportOptions.allowedOrigins}.
   */
  allowedOrigins?: string[];
  /** Reads an environment variable (injectable for tests). */
  readEnv?: (name: string) => string | undefined;
  /** Abort to stop the HTTP server (test hook; the CLI runs until killed). */
  signal?: AbortSignal;
  /** Called once the HTTP listener is bound, with its address (test hook). */
  onListen?: (address: { hostname: string; port: number }) => void;
}

/** Resolve the build registry for `zuke mcp --registry` — defaulting on `.zuke/builds`. */
function resolveMcpRegistry(
  build: Build,
  readEnv: (name: string) => string | undefined,
): BuildRegistry | undefined {
  return resolveBuildRegistry(undefined, build.registry(), {
    readEnv,
    host: defaultStateHost,
    defaultDir: absolutePath(
      findConfigDir(process.cwd(), pathExists) ?? process.cwd(),
    )(".zuke", "builds").path,
    enableDefault: true,
  });
}

/** Resolve the store for MCP — like a run, always defaulting on so run tools work. */
function resolveMcpStore(
  build: Build,
  option: StateStore | undefined,
  readEnv: (name: string) => string | undefined,
): StateStore | undefined {
  return resolveStateStore(option, build.stateStore(), {
    readEnv,
    host: defaultStateHost,
    defaultDir: absolutePath(
      findConfigDir(process.cwd(), pathExists) ?? process.cwd(),
    )(".zuke", "runs").path,
    enableDefault: true,
  });
}

/**
 * Serve the build over MCP. Without {@link ServeMcpOptions.http} it runs on
 * stdin/stdout until the input stream closes; with it, over HTTP until the
 * server is stopped. Returns the process exit code. Diagnostics go to stderr so
 * they never corrupt a JSON-RPC stream.
 */
export async function serveMcp(
  build: Build,
  options: ServeMcpOptions = {},
): Promise<number> {
  const readEnv = options.readEnv ?? defaultReadEnv;
  // Resolve the durable store (audit + run tools) and the operator token once,
  // then hand them to the server alongside the caller's options.
  const store = resolveMcpStore(build, options.stateStore, readEnv);
  const operatorToken = options.operatorToken ?? readEnv("ZUKE_OPERATOR_TOKEN");
  // The authenticator: an explicit option wins outright, else the build's own
  // seams — `override mcpAuth()`, or the older `override mcpIdentity()` adapted
  // onto it. Declaring both is refused rather than resolved, so an author never
  // ends up with one gate live and the other only looking it.
  const declared = build.mcpAuth();
  const hook = build.mcpIdentity();
  if (declared !== undefined && hook !== undefined) {
    cliReporter.error(
      "zuke mcp: this build declares both mcpAuth() and mcpIdentity() — keep " +
        "one: mcpAuth() is the general seam, and mcpIdentity() is sugar for a " +
        "header-trusting authenticator.",
    );
    return 1;
  }
  const authenticator = options.authenticator ?? declared ??
    (hook === undefined ? undefined : authenticatorFromHook(hook));
  // Validated here rather than on first request: a malformed resource
  // identifier is an authoring mistake, and discovering it when a client
  // finally asks means discovering it as a client that cannot authenticate.
  const protectedResource = build.mcpProtectedResource();
  if (protectedResource !== undefined) {
    try {
      metadataDocument(protectedResource);
    } catch (error) {
      cliReporter.error(`zuke mcp: ${messageOf(error)}`);
      return 1;
    }
  }
  // The role policy applies to a seam that was declared *as* an authenticator.
  // The legacy `mcpIdentity()` hook never had roles to give, so a build using it
  // keeps the allow-list and operator token as its only gates.
  const enforceRoles = options.enforceRoles ??
    (options.authenticator !== undefined || declared !== undefined);
  // Every authenticator runs on every request. Only one declared *as*
  // authentication also satisfies the non-loopback bind guard: `mcpIdentity()`
  // is sugar for trusting a header a proxy injected, and its whole contract
  // assumes something in front has already authenticated the caller — so on a
  // directly reachable endpoint it authenticates nobody, because any caller
  // sets that header itself. Such a build needed a bearer token to bind before
  // this seam existed, and still does.
  const authenticates = options.authenticator !== undefined ||
    declared !== undefined;
  // An injected registry (tests) wins; otherwise `--registry` resolves one.
  const registry = options.registry ??
    (options.useRegistry ? resolveMcpRegistry(build, readEnv) : undefined);
  // In registry mode the server serves the catalog (spawning registered builds);
  // otherwise it serves the single launched build in-process.
  const server: McpHandler = registry !== undefined
    ? new RegistryMcpServer(registry, {
      allowRun: options.allowRun,
      allowRunPatterns: options.allowRunPatterns,
      protectPatterns: options.protectPatterns,
      confirmDestructive: options.confirmDestructive,
      operatorToken,
      stateStore: store,
      actor: options.actor,
      authenticator,
      enforceRoles,
      readEnv,
      version: options.version,
      runner: options.runner,
      maxConcurrentRuns: options.maxConcurrentRuns,
    })
    : new McpServer(build, {
      ...options,
      readEnv,
      stateStore: store,
      operatorToken,
      authenticator,
      enforceRoles,
    });
  if (options.http !== undefined) {
    return await serveMcpHttp(
      server,
      options.http,
      options,
      authenticator,
      authenticates,
      protectedResource,
    );
  }
  if (!options.quiet) {
    const mode = options.allowRun ? "run enabled" : "read-only";
    const source = registry !== undefined ? "registry, " : "";
    cliReporter.error(
      `zuke mcp: serving on stdio (${source}${mode}). Press Ctrl-C to stop.`,
    );
  }
  await serveStdio(
    (message, ctx) => server.handleMessage(message, ctx),
    options.input,
    options.output,
    unqueuedBy(server),
  );
  return 0;
}

/**
 * Serve over the HTTP transport. Enforces the security default: a non-loopback
 * bind **must** authenticate its callers — with a bearer token (from
 * {@link ServeMcpOptions.token} or `ZUKE_MCP_TOKEN`) or with an authenticator
 * declared as authentication (`authenticates`) — else the server refuses to
 * start rather than exposing an unauthenticated endpoint. A loopback bind may
 * run without either. `authenticator` is what actually runs per request, which
 * includes a `mcpIdentity()` hook that does not itself satisfy the guard.
 */
async function serveMcpHttp(
  server: McpHandler,
  address: HttpAddress,
  options: ServeMcpOptions,
  authenticator: McpAuthenticator | undefined,
  authenticates: boolean,
  protectedResource: ProtectedResourceSettings | undefined,
): Promise<number> {
  const readEnv = options.readEnv ?? defaultReadEnv;
  const token = options.token ?? readEnv("ZUKE_MCP_TOKEN");
  const hasToken = token !== undefined && token !== "";
  if (!isLoopbackHost(address.host) && !hasToken && !authenticates) {
    cliReporter.error(
      `zuke mcp: refusing to bind ${address.host}:${address.port} without ` +
        `authentication. A non-loopback MCP endpoint must be authenticated — ` +
        `set ZUKE_MCP_TOKEN, declare mcpAuth() on the build, or bind 127.0.0.1 ` +
        `for local-only access. (mcpIdentity() does not authenticate a ` +
        `directly reachable endpoint: it trusts a header, which a direct ` +
        `caller sets itself.)`,
    );
    return 1;
  }
  if (!options.quiet) {
    const mode = options.allowRun ? "run enabled" : "read-only";
    const source =
      options.registry !== undefined || options.useRegistry === true
        ? "registry, "
        : "";
    const auth = authenticator !== undefined
      ? (hasToken ? "authenticator + bearer token" : "authenticator")
      : hasToken
      ? "bearer token required"
      : "no auth (loopback only)";
    cliReporter.error(
      `zuke mcp: serving on http://${address.host}:${address.port} ` +
        `(${source}${mode}, ${auth}). Press Ctrl-C to stop.`,
    );
  }
  await serveHttp(
    (message, ctx, identity) => server.handleMessage(message, ctx, identity),
    {
      host: address.host,
      port: address.port,
      token: hasToken ? token : undefined,
      allowedOrigins: options.allowedOrigins,
      signal: options.signal,
      onListen: options.onListen,
      concurrent: server.concurrent,
      unqueued: unqueuedBy(server),
      authenticator,
      protectedResource,
    },
  );
  return 0;
}

/**
 * The messages `server` answers beside a transport's one-at-a-time queue, the
 * same choice on stdio and HTTP: none, for a server that names none.
 */
function unqueuedBy(server: McpHandler): (message: unknown) => boolean {
  return (message) => server.unqueued?.(message) === true;
}
