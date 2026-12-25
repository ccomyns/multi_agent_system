// Seek an authored HTML composition deterministically, independent of wall-clock speed.
const { chromium } = require("playwright");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { resolve } = require("node:path");
const { pathToFileURL } = require("node:url");

async function capture(seconds) {
  if (!Number.isInteger(seconds) || seconds < 5 || seconds > 180) throw Error("Expected duration in seconds");
  const browser = await chromium.launch(process.env.CHROME_CHANNEL ? { channel: process.env.CHROME_CHANNEL } : {});
  let encoder;
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await page.route(/^https?:/, route => route.abort());
    const errors = [];
    page.on("pageerror", error => errors.push(error));
    await page.goto(pathToFileURL(resolve("index.html")).href);
    await page.evaluate(() => document.fonts.ready.then(() => true));
    encoder = spawn("ffmpeg", ["-y","-loglevel","error","-f","image2pipe","-framerate","30",
      "-i","pipe:0","-an","-c:v","libx264","-threads","2","-preset","veryfast","-crf","16",
      "-pix_fmt","yuv420p","render.mp4"], { stdio: ["pipe","ignore","inherit"] });
    const done = once(encoder, "close");
    encoder.stdin.on("error", error => errors.push(error));
    for (let i = 0; i < 30 * seconds; i++) {
      await page.evaluate(t => window.seek(t), i / 30);
      if (errors.length) throw errors[0];
      const frame = await page.screenshot({type:"jpeg",quality:96});
      if (!encoder.stdin.write(frame)) await once(encoder.stdin, "drain");
    }
    encoder.stdin.end();
    if ((await done)[0]) throw Error("Encoding failed");
  } finally {
    if (encoder?.exitCode === null) encoder.kill();
    await browser.close();
  }
}
capture(Number(process.argv[2])).catch(e => { console.error(e); process.exitCode = 1; });
