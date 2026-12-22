// The host selects one checked-in test. Project-wide build hooks and reporters
// would run additional programs that are unrelated to that test.
export default {
  cacheDir: "/tmp/fogline-vite",
  test: { environment: "node", passWithNoTests: false, fileParallelism: false, maxWorkers: 1 },
};
