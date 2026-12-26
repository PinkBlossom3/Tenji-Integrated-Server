import fs from "node:fs";
import path from "node:path";

const root = path.resolve(process.argv[2] || "work/tenji");
const read = p => fs.readFileSync(path.join(root, p), "utf8");
const write = (p, value) => fs.writeFileSync(path.join(root, p), value);

const pkgPath = path.join(root, "package.json");
const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
pkg.dependencies = pkg.dependencies || {};
pkg.dependencies["seanime-server"] = "file:modules/seanime-server";
// Expo SDK 58 / ExpoModulesCore 58 expects the React Native 0.88.1
// RCTStatusBarAppearance Objective-C class. Tenji upstream was still pinned
// to react-native-tvos 0.88.0-0, which predates that exported class and causes
// dyld to abort at launch when ExpoModulesCore is loaded.
pkg.dependencies["react-native"] = "npm:react-native-tvos@0.88.1-0";
write("package.json", JSON.stringify(pkg, null, 2) + "\n");

const configPath = path.join(root, "app.config.ts");
let config = fs.readFileSync(configPath, "utf8");
// Keep the installed iOS app branded as Tenji rather than exposing the
// upstream Seanime project name on the home screen. Preserve the Seanime URL
// scheme so existing deep links and integrations continue to work.
config = config.replace('name: isTV ? "Seanime Tenji" : "Seanime",', 'name: isTV ? "Tenji TV" : "Tenji",');
if (!config.includes('name: isTV ? "Tenji TV" : "Tenji",')) {
  throw new Error("Could not apply Tenji app display name");
}
fs.writeFileSync(configPath, config);
if (!config.includes("./plugins/withSeanimeServerNative")) {
  const marker = '            "expo-router",';
  if (!config.includes(marker)) throw new Error("Could not find Expo plugin insertion point");
  config = config.replace(marker, '            "./plugins/withSeanimeServerNative",\n' + marker);
  fs.writeFileSync(configPath, config);
}


// Keep the upstream Seanime Expo plugin intact. It already declares the iOS
// local-network usage description and background audio mode. Mutating its
// Info.plist config here duplicated upstream behaviour and caused brittle
// patching against changes in the plugin's formatting.
const nativePluginPath = "plugins/withSeanimeServerNative.js";
let nativePlugin = read(nativePluginPath);
if (!nativePlugin.includes("withInfoPlist") || !nativePlugin.includes("NSLocalNetworkUsageDescription")) {
  throw new Error("Upstream Seanime Expo plugin is missing its iOS local-network configuration");
}
// Localhost HTTP is the embedded server transport. Permit only Apple's local
// networking ATS exception rather than enabling arbitrary cleartext traffic.
if (!nativePlugin.includes("NSAllowsLocalNetworking")) {
  const marker = '        plist.NSLocalNetworkUsageDescription =';
  if (!nativePlugin.includes(marker)) throw new Error("Could not find iOS local-network plist insertion point");
  nativePlugin = nativePlugin.replace(
    marker,
    '        plist.NSAppTransportSecurity = { ...(plist.NSAppTransportSecurity ?? {}), NSAllowsLocalNetworking: true }\n' + marker
  );
  write(nativePluginPath, nativePlugin);
}


const profilePath = "app/(app)/(tabs)/(profile)/index.tsx";
let profile = read(profilePath);
if (!profile.includes('label="Extensions & Plugins"')) {
  const marker = '                        <ProfileMenuItem\n                            icon="server-outline"\n                            label="Change Server URL"';
  if (!profile.includes(marker)) throw new Error("Could not find settings insertion point for Extensions & Plugins");
  const entry = '                        <ProfileMenuItem\n                            icon="apps-outline"\n                            label="Extensions & Plugins"\n                            detail="Install plugins, browse the marketplace, and manage providers"\n                            onPress={() => router.push("/(app)/(tabs)/(profile)/extensions-and-plugins" as never)}\n                        />\n                        <RowDivider />\n';
  profile = profile.replace(marker, entry + marker);
  write(profilePath, profile);
}
if (!profile.includes('label="Embedded Server"')) {
  const marker = '                        <ProfileMenuItem\n                            icon="server-outline"\n                            label="Change Server URL"';
  if (!profile.includes(marker)) throw new Error("Could not find Change Server URL settings entry");
  const entry = '                        <ProfileMenuItem\n                            icon="hardware-chip-outline"\n                            label="Embedded Server"\n                            detail="Server status, connection check, and startup controls"\n                            onPress={() => router.push("/(app)/(tabs)/(profile)/embedded-server" as never)}\n                        />\n                        <RowDivider />\n';
  profile = profile.replace(marker, entry + marker);
  write(profilePath, profile);
}

const layoutPath = "app/(app)/(tabs)/(profile)/_layout.tsx";
let layout = read(layoutPath);
if (!layout.includes('name="embedded-server"')) {
  layout = layout.replace('            <Stack.Screen name="index" />', '            <Stack.Screen name="index" />\n            <Stack.Screen name="embedded-server" />');
}
if (!layout.includes('name="extensions-and-plugins"')) {
  layout = layout.replace('            <Stack.Screen name="index" />', '            <Stack.Screen name="index" />\n            <Stack.Screen name="extensions-and-plugins" />');
}
write(layoutPath, layout);

for (const required of ["plugins/withSeanimeServerNative.js", "modules/seanime-server/src/index.ts", "app/(app)/(tabs)/(profile)/embedded-server.tsx", "app/(app)/(tabs)/(profile)/extensions-and-plugins.tsx"]) {
  if (!fs.existsSync(path.join(root, required))) throw new Error("Missing integrated file: " + required);
}

const wrapperPath = "src/api/components/server-data-wrapper.tsx";
let wrapper = read(wrapperPath)
// Keep the application bootstrap independent from the embedded Go runtime.
wrapper = wrapper.replace(
  'import { ActivityIndicator, Alert, Image, TouchableOpacity, View } from "react-native"',
  'import { Alert, Image, View } from "react-native"',
)
wrapper = wrapper.replace('import { startServer, stopServer, getStatus } from "seanime-server"\n', "")
const wrapperStart = wrapper.indexOf("export function ServerUrlWrapper(")
const wrapperEnd = wrapper.indexOf("export function ServerDataWrapper(")
if (wrapperStart < 0 || wrapperEnd < 0) throw new Error("Could not locate ServerUrlWrapper boundaries")
const serverUrlWrapper = [
  "export function ServerUrlWrapper({ children }: { children: React.ReactNode }) {",
  "    const serverUrl = useServerUrl()",
  "    const setServerUrl = useSetServerUrl()",
  "    const pathname = usePathname()",
  "    const didResolveInitialRoute = React.useRef(false)",
  "",
  "    React.useEffect(() => {",
  '        if (pathname === "/set-server-url") return',
  "        if (didResolveInitialRoute.current) return",
  "        didResolveInitialRoute.current = true",
  "        if (!serverUrl) {",
  "            // Configure localhost as the default target, but do not start it.",
  '            void setServerUrl("http://127.0.0.1:43211")',
  "        }",
  '        router.replace("/(app)/(tabs)/(library)")',
  "    }, [serverUrl, setServerUrl, pathname])",
  "",
  "    return <>{children}</>",
  "}",
  "",
].join("\n")
wrapper = wrapper.slice(0, wrapperStart) + serverUrlWrapper + wrapper.slice(wrapperEnd)
write(wrapperPath, wrapper);
const offlineFallbackAnchor = "    const effectiveStatus = _serverStatus || cachedStatus\n    const requiresServerAuth = !!effectiveStatus?.serverHasPassword"
if (!wrapper.includes("isEmbeddedServerUrl")) {
  if (!wrapper.includes(offlineFallbackAnchor)) throw new Error("Could not locate offline server fallback insertion point")
  wrapper = wrapper.replace(offlineFallbackAnchor, `    const effectiveStatus = _serverStatus || cachedStatus
    const isEmbeddedServerUrl = !!serverUrl && (serverUrl.startsWith("http://127.0.0.1:") || serverUrl.startsWith("http://localhost:"))
    React.useEffect(() => {
        // If Seanime is stopped, finish opening Tenji in offline mode so Settings remains accessible.
        if (isEmbeddedServerUrl && isError && !effectiveStatus && !manualOffline) setManualOffline(true)
    }, [isEmbeddedServerUrl, isError, effectiveStatus, manualOffline, setManualOffline])
    const requiresServerAuth = !!effectiveStatus?.serverHasPassword`)
  write(wrapperPath, wrapper)
}

const finalProfile = read(profilePath);
const finalLayout = read(layoutPath);
const finalNativePlugin = read(nativePluginPath);
const finalExtensions = read("app/(app)/(tabs)/(profile)/extensions-and-plugins.tsx");
const finalWrapper = read(wrapperPath);
const finalPackage = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
// Torrent playback is a core Tenji feature: keep its native player, server
// stream endpoints, WebSocket handoff, and torrent selection UI in the build.
const torrentHookPath = "src/api/hooks/torrentstream.hooks.ts";
const torrentControllerPath = "src/components/features/torrentstream/use-torrent-stream-controller.ts";
const torrentSectionPath = "src/components/features/torrentstream/anime-entry-torrent-stream-section.tsx";
const playbackCoordinatorPath = "src/lib/player/playback-coordinator.ts";
const torrentHooks = read(torrentHookPath);
const torrentController = read(torrentControllerPath);
const torrentSection = read(torrentSectionPath);
const playbackCoordinator = read(playbackCoordinatorPath);
const torrentEndpointPath = "src/api/generated/endpoints.ts";
const torrentEndpoints = read(torrentEndpointPath);
const verification = [
  [finalPackage.dependencies?.["seanime-server"] === "file:modules/seanime-server", "Local Seanime module dependency"],
  [finalPackage.dependencies?.["react-native"] === "npm:react-native-tvos@0.88.1-0", "React Native TV 0.88.1 ABI aligned with Expo SDK 58"],
  [finalNativePlugin.includes("NSLocalNetworkUsageDescription"), "iOS local network usage description"],
  [finalNativePlugin.includes("NSAllowsLocalNetworking"), "iOS localhost ATS exception"],
  [finalProfile.includes('label="Embedded Server"'), "Embedded Server settings entry"],
  [finalProfile.includes('label="Extensions & Plugins"'), "Extensions & Plugins settings entry"],
  [finalLayout.includes('name="extensions-and-plugins"'), "Extensions & Plugins settings route"],
  [finalExtensions.includes('["plugin", "Plugins"]'), "Plugin marketplace category"],
  [finalExtensions.includes("All languages"), "Marketplace language filtering"],
  [finalExtensions.includes("useGrantPluginPermissions"), "Plugin permission approval flow"],
  [finalExtensions.includes("useGetMarketplaceExtensions"), "Seanime marketplace API integration"],
  [finalExtensions.includes("useGetExtensionUserConfig"), "Extension preferences support"],
  [finalExtensions.includes("Plugin tray settings"), "Plugin tray settings"],
  [finalExtensions.includes("useSetPluginSettingsPinnedTrays"), "Pinned plugin tray API"],
  [finalLayout.includes('name="embedded-server"'), "Embedded Server settings route"],
  [!finalWrapper.includes("seanime-server") && !finalWrapper.includes("startServer(") && !finalWrapper.includes("getStatus("), "No server module or startup call during app bootstrap"],
  [finalWrapper.includes("http://127.0.0.1:43211") && finalWrapper.includes("setServerUrl"), "Local server URL configured without starting it"],
  [finalWrapper.includes("didResolveInitialRoute.current") && finalWrapper.includes("if (didResolveInitialRoute.current) return"), "Initial route redirect runs once and does not hijack settings navigation"],
  [torrentHooks.includes("useTorrentstreamStartStream") && torrentHooks.includes("useTorrentstreamStopStream"), "Torrent stream start and stop API hooks"],
  [torrentEndpoints.includes("/api/v1/torrentstream/start") && torrentEndpoints.includes("/api/v1/torrentstream/stop"), "Seanime torrent streaming HTTP endpoints"],
  [torrentController.includes("useTorrentstreamStartStream") && torrentController.includes("startTorrentStream"), "Torrent stream controller"],
  [torrentController.includes("Torrent stream request accepted"), "Torrent stream request and playback handoff"],
  [torrentSection.includes("TorrentStreamView") && torrentSection.includes("TorrentStreamPickerSheet"), "Torrent stream player and picker UI"],
  [playbackCoordinator.includes("torrentstream") && playbackCoordinator.includes("NativePlayerEventListener"), "Native torrent playback handoff"],
  [fs.existsSync(path.join(root, "modules/expo-mpv-player")), "Tenji native MPV player module"],
];
for (const [passed, name] of verification) {
  if (!passed) throw new Error("Integration verification failed: " + name);
}

console.log("Embedded server, Extensions & Plugins marketplace, manual server startup, Settings routes, and Expo plugin integrated and verified.");
