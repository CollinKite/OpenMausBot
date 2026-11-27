// Local-only fork flag for the Electron main process; mirrors shared/local-only.ts (TS cannot be imported from here).
// preload.cjs is sandboxed and cannot require this file, so it keeps its own copy of the constant: keep all three in step.
export const LOCAL_ONLY = true;

/** An ipcMain that registers nothing: lets cloud installers keep returning their objects without opening any channel. */
export const inertIpcMain = { handle() {}, handleOnce() {}, on() {}, once() {}, removeHandler() {}, removeListener() {}, removeAllListeners() {} };
