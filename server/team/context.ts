import { AsyncLocalStorage } from 'node:async_hooks';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Role } from '../../shared/team.ts';
import type { Workspace } from './identity.ts';

export type TeamContext = {
  req: IncomingMessage;
  res: ServerResponse;
  project: string;
  projectDir: string;
  path: string;
  query: URLSearchParams;
  actor: { type: 'user'; handle: string; role: Role } | { type: 'runner'; id: string };
  body?: Buffer;
  members: string[];
};

export type TeamRequest = {
  req: IncomingMessage;
  workspace: Workspace;
  origin: string;
  url: string;
};

// The HTTPS launcher and the bundled Next handlers load separate copies of this module.
const symbol = Symbol.for('e2e-flow.team-request');
const runtime = globalThis as typeof globalThis & { [symbol]?: AsyncLocalStorage<TeamRequest> };
export const teamRequest = runtime[symbol] ??= new AsyncLocalStorage<TeamRequest>();

export function isTeamMode() {
  return teamRequest.getStore() !== undefined;
}
