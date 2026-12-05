/**
 * @file Shared tool errors so the write engine and the tool runner can import
 * them without a cycle (tools.js ↔ writes.js).
 */

export class ToolError extends Error {
  constructor(code, message, extra) {
    super(message || code);
    this.code = code;
    if (extra) this.extra = extra;
  }
}

/** Thrown for a tool name that is not registered (MCP: JSON-RPC -32602). */
export class UnknownToolError extends Error {}
