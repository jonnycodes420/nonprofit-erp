// server/imports/readWorker.mjs · FIX-71. The thread readFile.js reads a big file on. Pure: no database, no network.
import { parentPort, workerData } from "node:worker_threads";
import { understand } from "../../shared/sheetRead.js";
parentPort.postMessage(understand(workerData));
