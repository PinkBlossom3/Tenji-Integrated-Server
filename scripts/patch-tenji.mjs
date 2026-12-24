import fs from "node:fs";
import path from "node:path";

const root = path.resolve(process.argv[2] || "work/tenji");
const pkgPath = path.join(root, "package.json");
const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
pkg.dependencies = pkg.dependencies || {};
pkg.dependencies["seanime-server"] = "file:modules/seanime-server";
fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n");

const configPath = path.join(root, "app.config.ts");
let config = fs.readFileSync(configPath, "utf8");
if (!config.includes("./plugins/withSeanimeServerNative")) {
  config = config.replace(
    /plugins:\s*\[/,
    'plugins: [\n            "./plugins/withSeanimeServerNative",'
  );
}
fs.writeFileSync(configPath, config);

const info = path.join(root, "plugins/withSeanimeServerNative.js");
if (!fs.existsSync(info)) throw new Error("Seanime native config plugin was not copied");
console.log("Injected Seanime native module and Expo config plugin.");
