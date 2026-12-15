'use strict';

const net = require('node:net');
const os = require('node:os');

function hasIPv6Interface() {
  return Object.values(os.networkInterfaces()).some(entries => entries?.some(entry =>
    entry.family === 'IPv6' && !entry.internal && !/^fe[89ab]/i.test(entry.address)));
}

// Both DNS passes must go through the caller's full public-address validation.
async function pinnedConnection(url, resolveAddress) {
  let target = await resolveAddress(0);
  if (target.family === 6 && !hasIPv6Interface()) {
    const hostname = url.hostname.replace(/^\[|\]$/g, '');
    if (!net.isIP(hostname)) {
      try { target = await resolveAddress(4); }
      catch (error) {
        if (!['ENOTFOUND', 'ENODATA'].includes(error.code)) throw error;
      }
    }
    if (target.family !== 4) {
      throw Object.assign(new Error('No usable IPv6 interface or IPv4 address'), { code: 'ENETUNREACH' });
    }
  }
  const { address, family } = target;
  return {
    family,
    autoSelectFamily: false,
    lookup(_hostname, options, callback) {
      // A synchronous connect failure can otherwise precede Node's TLS error listener.
      if (options.all) process.nextTick(callback, null, [{ address, family }]);
      else process.nextTick(callback, null, address, family);
    }
  };
}

module.exports = { pinnedConnection };
