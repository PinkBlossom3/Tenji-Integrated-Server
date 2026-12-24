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
let wrapper = read(wrapperPath);
wrapper = wrapper.replace('import { Alert, Image, View } from "react-native"', 'import { ActivityIndicator, Alert, Image, TouchableOpacity, View } from "react-native"');
if (!wrapper.includes('from "seanime-server"')) {
  wrapper = wrapper.replace(
    'import { ApiLoaders } from "@/api/components/api-loaders"',
    'import { startServer, stopServer, getStatus } from "seanime-server"\nimport { ApiLoaders } from "@/api/components/api-loaders"'
  );
}
const wrapperStart = wrapper.indexOf("export function ServerUrlWrapper(");
const wrapperEnd = wrapper.indexOf("export function ServerDataWrapper(");
if (wrapperStart < 0 || wrapperEnd < 0) throw new Error("Could not locate ServerUrlWrapper boundaries");
const serverUrlWrapper = `export function ServerUrlWrapper({ children }: { children: React.ReactNode }) {
    const serverUrl = useServerUrl()
    const setServerUrl = useSetServerUrl()
    const pathname = usePathname()
    const [isProvisioning, setIsProvisioning] = React.useState(!serverUrl || serverUrl.startsWith("http://127.0.0.1:") || serverUrl.startsWith("http://localhost:"))
    const [startupError, setStartupError] = React.useState<string | null>(null)
    const [retryCount, setRetryCount] = React.useState(0)
    const [showExternalSetup, setShowExternalSetup] = React.useState(false)

    React.useEffect(() => {
        let cancelled = false
        async function checkServerUrl() {
            const isEmbeddedServer = !serverUrl || serverUrl.startsWith("http://127.0.0.1:") || serverUrl.startsWith("http://localhost:")
            if (!isEmbeddedServer) {
                setShowExternalSetup(false)
                setIsProvisioning(false)
                if (pathname !== "/set-server-url") router.replace("/(app)/(tabs)/(library)")
                return
            }

            // Start the embedded backend on first launch and every later launch.
            setIsProvisioning(true)
            setStartupError(null)
            try {
                const current = await getStatus()
                let status = current.isRunning
                    ? current
                    : await startServer({ port: 43211 })
                if (cancelled) return
                let localUrl = status.url || "http://127.0.0.1:43211"
                const waitUntilReady = async (url: string) => {
                    const startupDeadline = Date.now() + 20000
                    while (!cancelled && Date.now() < startupDeadline) {
                        const controller = new AbortController()
                        const timeout = setTimeout(() => controller.abort(), 1500)
                        try {
                            const response = await fetch(url + "/api/v1/status", { signal: controller.signal })
                            if (response.ok) {
                                const payload = await response.json() as { data?: { serverReady?: boolean } }
                                if (payload.data?.serverReady === true) return true
                            }
                        } catch {
                            // The native server process may be running before Echo is ready.
                        } finally {
                            clearTimeout(timeout)
                        }
                        await new Promise(resolve => setTimeout(resolve, 500))
                    }
                    return false
                }
                let ready = await waitUntilReady(localUrl)
                // A stale native "running" flag can survive a failed server startup.
                // Recover once automatically instead of trapping the user on this screen.
                if (!cancelled && !ready && current.isRunning) {
                    await stopServer()
                    status = await startServer({ port: 43211 })
                    localUrl = status.url || "http://127.0.0.1:43211"
                    ready = await waitUntilReady(localUrl)
                }
                if (cancelled) return
                if (!ready) throw new Error("The embedded Seanime server did not become ready after startup and one recovery attempt.")
                await setServerUrl(localUrl)
                if (!cancelled) {
                    setIsProvisioning(false)
                    router.replace("/(app)/(tabs)/(library)")
                }
            } catch (error) {
                if (!cancelled) {
                    setIsProvisioning(false)
                    setStartupError(error instanceof Error ? error.message : "The embedded server could not start.")
                }
            }
        }

        void checkServerUrl()
        return () => { cancelled = true }
    }, [serverUrl, setServerUrl, retryCount])

    if (showExternalSetup) return <>{children}</>

    if (startupError) {
        return (
            <View className="flex-1 items-center justify-center bg-background gap-4 px-8">
                <Text className="text-xl font-semibold text-foreground">Could not start Seanime</Text>
                <Text className="text-sm text-muted-foreground text-center">{startupError}</Text>
                <TouchableOpacity accessibilityRole="button" onPress={() => setRetryCount(value => value + 1)} className="w-full max-w-xs rounded-full bg-primary p-4 items-center">
                    <Text className="font-semibold text-primary-foreground">Retry server startup</Text>
                </TouchableOpacity>
                <TouchableOpacity accessibilityRole="button" onPress={() => { setShowExternalSetup(true); router.replace("/(out)/set-server-url") }} className="w-full max-w-xs rounded-full border border-border p-4 items-center">
                    <Text className="font-semibold text-foreground">Connect to another server</Text>
                </TouchableOpacity>
            </View>
        )
    }

    return isProvisioning ? (
        <View className="flex-1 items-center justify-center bg-background gap-4">
            <ActivityIndicator size="large" />
            <Text className="text-base text-foreground">Starting your embedded Seanime server…</Text>
            <Text className="text-sm text-muted-foreground">Tenji will connect automatically when the server is ready.</Text>
        </View>
    ) : <>{children}</>
}

`;
wrapper = wrapper.slice(0, wrapperStart) + serverUrlWrapper + wrapper.slice(wrapperEnd);
write(wrapperPath, wrapper);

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
  [finalWrapper.includes('from "seanime-server"'), "Native server module import"],
  [finalWrapper.includes("import { startServer, stopServer, getStatus } from \"seanime-server\""), "Native server start, stop, and status APIs"],
  [finalWrapper.includes("await stopServer()") && finalWrapper.includes("one recovery attempt"), "Stale server automatic recovery"],
  [finalWrapper.includes("payload.data?.serverReady === true"), "Backend initialization readiness check"],
  [finalWrapper.includes("Retry server startup"), "First-launch retry screen"],
  [finalWrapper.includes("setShowExternalSetup(true)"), "External server setup fallback"],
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

console.log("Embedded server, Extensions & Plugins marketplace, automatic first-launch provisioning, Settings routes, and Expo plugin integrated and verified.");
