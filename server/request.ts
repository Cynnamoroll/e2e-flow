import { AsyncLocalStorage } from 'node:async_hooks';
import type { IncomingMessage } from 'node:http';

// Next bundles the page separately from the launcher, and headers() cannot attest to the socket.
const key = Symbol.for('e2e-flow.localRequest');
const runtime = globalThis as typeof globalThis & { [key]?: AsyncLocalStorage<IncomingMessage> };
export const localRequest = runtime[key] ??= new AsyncLocalStorage<IncomingMessage>();
