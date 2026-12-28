"use strict";

// Abort the operation through its signal AND stop waiting even if the host,
// native permission dialog or transport ignores cancellation. Always observe
// the late promise so its completion can never resume the caller.
function waitForProvider(signal, start) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    function finish(callback, value) {
      signal.removeEventListener("abort", cancel);
      if (signal.aborted) reject(signal.reason);
      else callback(value);
    }
    function cancel() { reject(signal.reason); }
    signal.addEventListener("abort", cancel, { once: true });
    try {
      Promise.resolve(start()).then(
        value => finish(resolve, value),
        error => finish(reject, error)
      );
    } catch (error) { finish(reject, error); }
  });
}
module.exports = { waitForProvider };
