// Only compile the pinned application source. Job output is strictly data.
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { chromium } = require("playwright");
const root = fs.existsSync(path.join(__dirname, "schema.ts"))
  ? __dirname
  : path.resolve(__dirname, "../../../admin/app/slides");
for (const ext of [".ts", ".tsx"]) {
  require.extensions[ext] = (mod, file) => {
    if (path.dirname(file) !== root) throw Error("Invalid renderer module");
    mod._compile(
      ts.transpileModule(fs.readFileSync(file, "utf8"), {
        fileName: file,
        compilerOptions: {
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.ReactJSX,
          module: ts.ModuleKind.CommonJS,
        },
      }).outputText,
      file,
    );
  };
}
require.extensions[".css"] = (mod) => {
  mod.exports = { default: new Proxy({}, { get: (_, key) => key }) };
};
const { NativeSlide } = require(path.join(root, "native-slide.tsx"));
const { validPresentation, isTheme, layouts } = require(path.join(root, "schema.ts"));
const css = fs.readFileSync(path.join(root, "native-slide.module.css"), "utf8");

function read(file, limit) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.size > limit) throw Error("Invalid file: " + file);
  return fs.readFileSync(file);
}

async function render() {
  const theme = JSON.parse(read("theme.json", 4096));
  if (!isTheme(theme)) throw Error("Invalid theme");
  const sample = process.argv.includes("--sample");
  const deck = sample
    ? { title: theme.name, slides: layouts(theme) }
    : JSON.parse(read("deck.json", 512000));
  if (!validPresentation(deck)) throw Error("Invalid deck.json. Check schema.ts and example-deck.json.");
  if (sample) fs.writeFileSync("example-deck.json", JSON.stringify(deck, null, 2));
  const out = sample ? "template" : "previews";
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch(
    process.env.CHROME_CHANNEL ? { channel: process.env.CHROME_CHANNEL } : {},
  );
  try {
    const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
    await page.route("**/*", (route) => route.abort());
    const problems = [];
    const assets = new Set();
    for (const [index, slide] of deck.slides.entries()) {
      if (slide.type === "content" && slide.asset && !assets.has(slide.asset)) {
        const file = path.join("assets", slide.asset);
        const svg = file.replace(/\.png$/, ".svg");
        const vector = fs.existsSync(svg);
        const bytes = read(vector ? svg : file, 4 * 1024 * 1024);
        // Decode artwork only as an image. Publish a newly rasterized PNG.
        const data =
          "data:image/" + (vector ? "svg+xml" : "png") + ";base64," + bytes.toString("base64");
        await page.setContent(
          '<body style="margin:0"><img style="width:1560px;height:1280px;object-fit:contain" src="' +
            data +
            '">',
        );
        const img = page.locator("img");
        await img.evaluate((el) => el.decode());
        fs.mkdirSync(out + "/assets", { recursive: true });
        await img.screenshot({ path: out + "/" + file });
        assets.add(slide.asset);
      }
      const html = renderToStaticMarkup(
        React.createElement(NativeSlide, { theme, slide, assetBase: "assets/" }),
      );
      await page.setContent(
        "<!doctype html><style>*{box-sizing:border-box}body{margin:0}" + css + "</style>" + html,
      );
      if (slide.type === "content" && slide.asset) {
        const png = fs.readFileSync(out + "/assets/" + slide.asset);
        await page.locator("img").evaluate(
          async (el, src) => {
            el.src = src;
            await el.decode();
          },
          "data:image/png;base64," + png.toString("base64"),
        );
      }
      const overflow = await page
        .locator(".slide > span")
        .evaluateAll((elements) =>
          elements
            .filter((el) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)
            .map((el) => el.className),
        );
      if (overflow.length) problems.push("Slide " + (index + 1) + " overflows: " + overflow.join(", "));
      await page.screenshot({ path: out + "/" + (index + 1) + ".png" });
    }
    if (problems.length) throw Error(problems.join("\n"));
    console.log("Validated " + deck.slides.length + " slides in " + out + "/");
  } finally {
    await browser.close();
  }
}
render().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
