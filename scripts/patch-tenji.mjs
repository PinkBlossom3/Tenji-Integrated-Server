import fs from "node:fs";
import path from "node:path";

const root = path.resolve(process.argv[2] || "work/tenji");
const read = p => fs.readFileSync(path.join(root, p), "utf8");
const write = (p, value) => fs.writeFileSync(path.join(root, p), value);

const pkgPath = path.join(root, "package.json");
const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
pkg.dependencies = pkg.dependencies || {};
pkg.dependencies["seanime-server"] = "file:modules/seanime-server";
write("package.json", JSON.stringify(pkg, null, 2) + "\n");

let config = read("app.config.ts");
if (!config.includes("./plugins/withSeanimeServerNative")) {
  config = config.replace(/plugins:\s*\[/, 'plugins: [\n            "./plugins/withSeanimeServerNative",');
  if (!config.includes("./plugins/withSeanimeServerNative")) throw new Error("Could not inject Seanime plugin");
  write("app.config.ts", config);
}

const profilePath = "app/(app)/(tabs)/(profile)/index.tsx";
let profile = read(profilePath);
if (!profile.includes("Embedded Seanime Server")) {
  const marker = 'label="Change Server URL"';
  if (!profile.includes(marker)) throw new Error("Could not find Change Server URL profile entry");
  profile = profile.replace(marker, 'label="Embedded Seanime Server"\n                            detail="Run Seanime directly on this device"\n                            onPress={() => router.push("/(app)/(tabs)/(profile)/embedded-server" as never)}\n                        />\n                        <RowDivider />\n                        <ProfileMenuItem\n                            icon="server-outline"\n                            ' + marker);
  write(profilePath, profile);
}

for (const required of ["plugins/withSeanimeServerNative.js", "modules/seanime-server/src/index.ts", "app/(app)/(tabs)/(profile)/embedded-server.tsx"]) {
  if (!fs.existsSync(path.join(root, required))) throw new Error("Missing integrated file: " + required);
}
console.log("Integrated Seanime native module, Expo plugin, and profile management entry.");
