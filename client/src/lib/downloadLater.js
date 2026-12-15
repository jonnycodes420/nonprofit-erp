// client/src/lib/downloadLater.js · HOUSE-2. downloadFile for a screen Home loads: the code comes down on the press,
// not with the page (perf-app holds Home's first look to a JavaScript budget). If that code can't be fetched the press
// still says so, in the browser's own box, since the line that would have said it is part of what didn't arrive.
export const downloadFile = (...args) => import("./downloadFile").then(m => m.downloadFile(...args), () => {
  const sentence = "Steward could not reach the server, so the file was not made. Check the connection and try again.";
  window.alert(sentence);
  return { ok: false, sentence };
});
