const net = require('node:net');

// Eve's compiler probes the live Gateway catalog even for a scripted model.
// Limit both fetch and lower-level Node connections in build and fixture processes.
const live = process.env.EVE_GATEWAY_ENABLED === 'yes';
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const options = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (options?.host !== '127.0.0.1' && !(live && options?.host === 'ai-gateway.vercel.sh')) {
    throw new Error('Unexpected connection');
  }
  return connect.apply(this, args);
};
const send = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(input.url ?? input);
  if (url.origin !== process.env.WORKFLOW_LOCAL_BASE_URL &&
      !(live && url.href === 'https://ai-gateway.vercel.sh/v4/ai/language-model')) {
    throw new Error('Offline');
  }
  return send(input, { ...init, redirect: 'error' });
};
