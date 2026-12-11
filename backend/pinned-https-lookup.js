'use strict';

const net = require('node:net');

function createPinnedHttpsLookup(address) {
  const family = net.isIP(address);
  if (!family) throw new TypeError('A valid pinned IP address is required.');

  return (hostname, options, callback) => {
    const done = typeof options === 'function' ? options : callback;
    if (typeof options === 'object' && options?.all === true) {
      done(null, [{ address, family }]);
      return;
    }
    done(null, address, family);
  };
}

module.exports = { createPinnedHttpsLookup };
