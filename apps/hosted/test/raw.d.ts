// Vite's `?raw` import gives a file's text: the recorded diffs and `git show` output under fixtures/github/patch.
declare module "*?raw" {
  const text: string;
  export default text;
}
