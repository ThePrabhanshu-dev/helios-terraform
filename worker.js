// Cloudflare Worker entry for the static HELIOS // TERRAFORM build.
// All application state lives in the browser; the Worker only serves hashed assets.
export default {
  async fetch(request, env) {
    return env.ASSETS.fetch(request);
  },
};
