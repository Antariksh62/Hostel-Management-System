// Coordinates Main Admin step-up MFA between the API interceptor and the global StepUpDialog.
// Concurrent requests that hit STEPUP_MFA_REQUIRED share a single verification prompt.
let listener = null;
let pending = null;

export function onStepUpRequested(fn) {
    listener = fn;
    return () => {
        if (listener === fn) listener = null;
    };
}

export function requestStepUp() {
    if (!listener) return Promise.reject(new Error('Step-up verification is unavailable.'));
    if (!pending) {
        pending = new Promise((resolve, reject) => listener({ resolve, reject }))
            .finally(() => { pending = null; });
    }
    return pending;
}
