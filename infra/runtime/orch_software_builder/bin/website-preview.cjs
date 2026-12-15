// Run in a fresh browser with no admin cookies or AWS credentials.
const { chromium } = require("playwright");

async function capture(url) {
  const site = new URL(url);
  if (site.protocol !== "https:" || !/^[a-z0-9-]+\.vercel\.app$/.test(site.hostname)
      || site.username || site.password || site.port) throw new Error("Invalid deployment URL");
  const browser = await chromium.launch({
    ...(process.platform === "darwin" ? { channel: "chrome", chromiumSandbox: true } : {}),
  });
  try {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 }, deviceScaleFactor: 0.75,
      reducedMotion: "reduce", serviceWorkers: "block", acceptDownloads: false,
    });
    await context.route("**/*", (route) => {
      const request = route.request();
      const target = new URL(request.url());
      const asset = ["image", "font", "stylesheet"].includes(request.resourceType())
        && ["fonts.googleapis.com", "fonts.gstatic.com", "images.unsplash.com"].includes(target.hostname);
      return target.origin === site.origin || (asset && target.protocol === "https:")
        ? route.continue() : route.abort();
    });
    await context.routeWebSocket("**/*", (socket) => socket.close());
    const page = await context.newPage();
    const response = await page.goto(site.href, { waitUntil: "domcontentloaded", timeout: 15000 });
    if (!response?.ok() || new URL(page.url()).origin !== site.origin) {
      throw new Error("Deployment unavailable: " + response?.status());
    }
    await page.waitForLoadState("networkidle", { timeout: 4500 }).catch(() => {});
    await page.waitForTimeout(900);
    const image = await page.screenshot({ type: "jpeg", quality: 83, animations: "disabled", timeout: 5000 });
    process.stdout.write(image);
  } finally {
    await browser.close();
  }
}

capture(process.argv[2]).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
