const { AsyncLocalStorage } = require("node:async_hooks");

const requestContextStorage = new AsyncLocalStorage();

/**
 * Runs `fn` inside an async context bound to `store` (e.g. { requestId }).
 */
function runWithRequestContext(store, fn) {
    return requestContextStorage.run(store, fn);
}

/**
 * Returns the active request context store, or null outside a request lifecycle.
 */
function getRequestContext() {
    return requestContextStorage.getStore() || null;
}

module.exports = {
    runWithRequestContext,
    getRequestContext
};
