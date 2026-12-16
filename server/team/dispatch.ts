import { HttpError } from '../http.ts';
import { authorizeProject, teamEndpoint } from './auth.ts';
import { handleAssets } from './assets.ts';
import { handleBoard } from './board.ts';
import { handleHistory } from './history.ts';
import { handleRepairs } from './repairs/api.ts';

export const dispatch = teamEndpoint(async (req, res) => {
  const ctx = await authorizeProject(req, res);
  if (ctx.path === '/repairs' || ctx.path.startsWith('/repairs/')) return handleRepairs(ctx);
  if (ctx.path === '/asset' || ctx.path === '/assets/missing') return handleAssets(ctx);
  if (ctx.path === '/board' || ctx.path.startsWith('/board/')) return handleBoard(ctx);
  if (ctx.path === '/baseline' || ctx.path === '/export' || ctx.path === '/runs' || ctx.path.startsWith('/runs/')) {
    return handleHistory(ctx);
  }
  throw new HttpError(404, 'Not found');
});
