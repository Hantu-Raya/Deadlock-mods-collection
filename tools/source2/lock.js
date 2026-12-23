'use strict';
// One Source 2 compile at a time on this PC, whichever build or checkout starts it: the compiler works in
// <Dota>/content/dota_addons/<name of the source folder>, and builds reuse names (both ShowRank editions stage in "src").
// The lock is a Windows named pipe, which only one process can own. Windows drops it when that process ends in any way,
// so there is no lock left behind to clean up.
const net = require('node:net');

const PIPE = '\\\\.\\pipe\\Source2Pipeline.Compiler';
const RETRY_MS = 250;

// A server that owns the pipe, or null while another one does.
function tryOwn(pipe) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', err => (err.code === 'EADDRINUSE' ? resolve(null) : reject(err)));
    server.listen(pipe, () => resolve(server));
  });
}

// Resolves when the owner is gone. An owner that cannot be connected to is looked at again a little later.
function ownerGone(pipe) {
  return new Promise(resolve => {
    const socket = net.connect(pipe);
    let connected = false;
    socket.on('connect', () => { connected = true; });
    socket.on('error', () => {});
    socket.on('close', () => (connected ? resolve() : setTimeout(resolve, RETRY_MS)));
    socket.resume();
  });
}

// Waits for the lock and returns the function that gives it back.
async function acquireCompilerLock(log, pipe = PIPE) {
  let server = await tryOwn(pipe);
  if (!server) log('Another Source 2 compile is running; waiting for it to finish.');
  while (!server) {
    await ownerGone(pipe);
    server = await tryOwn(pipe);
  }
  const waiting = new Set();
  server.on('connection', socket => {
    waiting.add(socket);
    socket.on('error', () => {});
    socket.on('close', () => waiting.delete(socket));
  });
  return () => new Promise(resolve => {
    server.close(() => resolve());
    for (const socket of waiting) socket.destroy();
  });
}

module.exports = { acquireCompilerLock };
