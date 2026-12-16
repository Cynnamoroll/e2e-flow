import { dispatch } from '../../../../server/team/dispatch.ts';

export const config = { api: { bodyParser: false, responseLimit: false } };
export default dispatch;
