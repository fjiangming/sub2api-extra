const { Agent } = require('undici');

function createPinnedDispatcher(resolution) {
  let cursor = 0;
  // Prefer IPv4 without dropping any address verified by the SSRF guard.
  const addresses = [...resolution.addresses].sort((left, right) => left.family - right.family);
  return new Agent({
    connect: {
      lookup(hostname, options, callback) {
        // Match dns.lookup timing so TLS has installed its error handler
        // before an immediate connection failure such as ENETUNREACH.
        if (String(hostname).toLowerCase() !== resolution.hostname) {
          process.nextTick(callback, new Error('Resolved hostname changed before connection'));
          return;
        }
        if (options?.all) {
          process.nextTick(callback, null, addresses.map((item) => ({ ...item })));
          return;
        }
        const selected = addresses[cursor % addresses.length];
        cursor += 1;
        process.nextTick(callback, null, selected.address, selected.family);
      }
    }
  });
}

module.exports = {
  createPinnedDispatcher
};
