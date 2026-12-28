import { parentPort, workerData } from "node:worker_threads";
import { publicArticleUrl, fetchAnonymous } from "./anonCrawl.mjs";
import { extractMarkdown } from "./extractMarkdown.mjs";

const {url,denyHosts}=workerData;
let article=null;
try {
  if(publicArticleUrl(url,denyHosts)) {
    const html=await fetchAnonymous(url,{signal:AbortSignal.timeout(21000),denyHosts});
    article=extractMarkdown(html);
  }
} catch { /* No anonymous proof, no record. */ }
parentPort.postMessage(article);
