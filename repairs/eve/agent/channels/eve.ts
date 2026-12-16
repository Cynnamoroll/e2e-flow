import { eveChannel } from 'eve/channels/eve';
import { httpBasic } from 'eve/channels/auth';

export default eveChannel({
  auth: [httpBasic({ username: 'repair', password: process.env.EVE_INTERNAL_AUTH! })],
});
