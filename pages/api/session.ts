import { handleSession, teamEndpoint } from '../../server/team/auth.ts';

export const config = { api: { bodyParser: false } };
export default teamEndpoint(handleSession);
