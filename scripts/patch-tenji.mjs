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
  profile = profile.replace('router.push("/(out)/set-server-url" as never)', 'router.push("/(out)/set-server-url?manual=1" as never)')
write(profilePath, profile);
}
if (!profile.includes('label="Embedded Server"')) {
  const marker = '                        <ProfileMenuItem\n                            icon="server-outline"\n                            label="Change Server URL"';
  if (!profile.includes(marker)) throw new Error("Could not find Change Server URL settings entry");
  const entry = '                        <ProfileMenuItem\n                            icon="hardware-chip-outline"\n                            label="Embedded Server"\n                            detail="Server status, connection check, and startup controls"\n                            onPress={() => router.push("/(app)/(tabs)/(profile)/embedded-server" as never)}\n                        />\n                        <RowDivider />\n';
  profile = profile.replace(marker, entry + marker);
  write(profilePath, profile);
}


if (!profile.includes('label="AniList Token Login"')) {
  const marker = '                    {activeStream ? (';
  if (!profile.includes(marker)) throw new Error("Could not find AniList settings insertion point");
  const entry = '                        <RowDivider />\n                        <ProfileMenuItem\n                            icon="key-outline"\n                            label="AniList Token Login"\n                            detail="Sign in with an AniList access token"\n                            onPress={() => router.push("/(app)/(tabs)/(profile)/anilist-login" as never)}\n                        />\n                    </ProfileMenuSection>\n\n';
  const close = profile.lastIndexOf('                    </ProfileMenuSection>', profile.indexOf(marker));
  if (close < 0) throw new Error("Could not find AniList settings section");
  profile = profile.slice(0, close) + entry + profile.slice(profile.indexOf(marker));
  write(profilePath, profile);
}


const anilistLoginPath = "app/(app)/(tabs)/(profile)/anilist-login.tsx";
const anilistLoginScreen = `import { useLogin, useLogout } from "@/api/hooks/auth.hooks"
import { useCurrentUser, useServerStatus } from "@/atoms/server.atoms"
import { ProfileSubpageHeader } from "@/components/features/profile/profile-menu"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Text } from "@/components/ui/text"
import { useIOSScrollRefreshRateWorkaround } from "@/hooks/use-ios-scroll-refresh-rate-workaround"
import { Ionicons } from "@expo/vector-icons"
import * as React from "react"
import { ActivityIndicator, Alert, Linking, Platform, ScrollView, View } from "react-native"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import { Redirect } from "expo-router"

export default function AniListLoginScreen() {
    if (Platform.isTV) return <Redirect href="/(app)/(tabs)/(profile)" />
    return <MobileAniListLoginScreen />
}

function MobileAniListLoginScreen() {
    const insets = useSafeAreaInsets()
    const user = useCurrentUser()
    const status = useServerStatus()
    const [token, setToken] = React.useState("")
    const login = useLogin()
    const logout = useLogout()
    useIOSScrollRefreshRateWorkaround()

    const openAniList = React.useCallback(async () => {
        const clientId = status?.anilistClientId || "15168"
        const url = \`https://anilist.co/api/v2/oauth/authorize?client_id=\${encodeURIComponent(clientId)}&response_type=token\`
        try {
            await Linking.openURL(url)
        } catch {
            Alert.alert("Unable to open AniList", "Open https://anilist.co and sign in to obtain an access token.")
        }
    }, [status?.anilistClientId])

    const submitToken = React.useCallback(() => {
        const value = token.trim()
        if (!value) {
            Alert.alert("Token required", "Paste your AniList access token before continuing.")
            return
        }
        login.mutate({ token: value })
    }, [login, token])

    const handleLogout = React.useCallback(() => {
        Alert.alert("Log out of AniList?", "Your AniList token will be removed from this Seanime server.", [
            { text: "Cancel", style: "cancel" },
            { text: "Log Out", style: "destructive", onPress: () => logout.mutate() },
        ])
    }, [logout])

    return (
        <View className="flex-1 bg-background" style={{ paddingTop: insets.top }}>
            <ProfileSubpageHeader title="AniList Login" detail="Connect AniList for metadata and your anime and manga lists." />
            <ScrollView className="flex-1" contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 40 }} keyboardShouldPersistTaps="handled">
                <View className="gap-4">
                    <View className="rounded-2xl border border-white/10 bg-white/[0.04] p-4 gap-2">
                        <View className="flex-row items-center gap-2">
                            <Ionicons name={user?.viewer?.name ? "checkmark-circle" : "person-circle-outline"} size={22} color={user?.viewer?.name ? "#4ade80" : "rgba(255,255,255,0.65)"} />
                            <Text className="text-base font-semibold text-foreground">
                                {user?.viewer?.name ? \`Connected as \${user.viewer.name}\` : "Not connected to AniList"}
                            </Text>
                        </View>
                        <Text className="text-sm leading-5 text-white/50">
                            {user?.viewer?.name ? "AniList authentication is active. Metadata and account-backed features can use your AniList account." : "An AniList access token is required for account-backed metadata. Obtain a token from AniList, then paste it below."}
                        </Text>
                    </View>
                    <View className="gap-2">
                        <Text className="text-sm font-medium text-foreground">1. Get an AniList access token</Text>
                        <Button variant="secondary" onPress={openAniList}>
                            <Text>Open AniList authorization</Text>
                        </Button>
                        <Text className="text-xs leading-5 text-white/40">
                            Sign in and authorize Seanime. Copy the access token value shown in the browser address after authorization.
                        </Text>
                    </View>
                    <View className="gap-2">
                        <Text className="text-sm font-medium text-foreground">2. Paste your access token</Text>
                        <Input value={token} onChangeText={setToken} placeholder="Paste AniList access token" autoCapitalize="none" autoCorrect={false} secureTextEntry textContentType="password" returnKeyType="done" editable={!login.isPending} />
                        <Button onPress={submitToken} disabled={!token.trim() || login.isPending}>
                            {login.isPending ? <ActivityIndicator color="white" /> : <Text>Log in with token</Text>}
                        </Button>
                    </View>
                    {user?.viewer?.name ? (
                        <Button variant="destructive" onPress={handleLogout} disabled={logout.isPending}>
                            {logout.isPending ? <ActivityIndicator color="white" /> : <Text>Log out of AniList</Text>}
                        </Button>
                    ) : null}
                    <Text className="text-xs leading-5 text-white/35">
                        Your token is sent to your configured Seanime server and stored using Seanime's existing account database.
                    </Text>
                </View>
            </ScrollView>
        </View>
    )
}
\`;
if (!fs.existsSync(path.join(root, anilistLoginPath))) write(anilistLoginPath, anilistLoginScreen);

const authHooksPath = "src/api/hooks/auth.hooks.ts";
let authHooks = read(authHooksPath);
const logoutStatusMarker = '        onSuccess: async () => {\\n            toast.success("Successfully logged out")';
if (authHooks.includes(logoutStatusMarker)) {
  authHooks = authHooks.replace(logoutStatusMarker, '        onSuccess: async data => {\\n            setServerStatus(data)\\n            toast.success("Successfully logged out")');
  write(authHooksPath, authHooks);
} else if (!authHooks.includes('onSuccess: async data => {\\n            setServerStatus(data)\\n            toast.success("Successfully logged out")')) {
  throw new Error("Could not patch AniList logout status refresh");
}


const layoutPath = "app/(app)/(tabs)/(profile)/_layout.tsx";
let layout = read(layoutPath);
if (!layout.includes('name="embedded-server"')) {
  layout = layout.replace('            <Stack.Screen name="index" />', '            <Stack.Screen name="index" />\n            <Stack.Screen name="embedded-server" />');
}
if (!layout.includes('name="extensions-and-plugins"')) {
  layout = layout.replace('            <Stack.Screen name="index" />', '            <Stack.Screen name="index" />\n            <Stack.Screen name="extensions-and-plugins" />');
}
if (!layout.includes('name="anilist-login"')) {
  layout = layout.replace('            <Stack.Screen name="index" />', '            <Stack.Screen name="index" />\n            <Stack.Screen name="anilist-login" />');
}
write(layoutPath, layout);

for (const required of ["plugins/withSeanimeServerNative.js", "modules/seanime-server/src/index.ts", "app/(app)/(tabs)/(profile)/embedded-server.tsx", "app/(app)/(tabs)/(profile)/extensions-and-plugins.tsx"]) {
  if (!fs.existsSync(path.join(root, required))) throw new Error("Missing integrated file: " + required);
}

const wrapperPath = "src/api/components/server-data-wrapper.tsx";
let wrapper = read(wrapperPath)
// Keep the application bootstrap independent from the embedded Go runtime.
wrapper = wrapper.replace('import { router, usePathname } from "expo-router"', 'import { router, useLocalSearchParams, usePathname } from "expo-router"')
wrapper = wrapper.replace('router.push("/(out)/set-server-url")', 'router.push("/(out)/set-server-url?manual=1")')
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
  "    const params = useLocalSearchParams<{ manual?: string }>()",
  "    const didResolveInitialRoute = React.useRef(false)",
  "",
  "    React.useEffect(() => {",
  '        if (pathname === "/set-server-url" && params.manual === "1") return',
  "        if (didResolveInitialRoute.current) return",
  "        didResolveInitialRoute.current = true",
  "        if (!serverUrl) {",
  "            // Configure localhost as the default target, but do not start it.",
  '            void setServerUrl("http://127.0.0.1:43211")',
  "        }",
  '        router.replace("/(app)/(tabs)/(library)")',
  "    }, [serverUrl, setServerUrl, pathname, params.manual])",
  "",
  '    if (!serverUrl && pathname === "/set-server-url" && params.manual !== "1") return null',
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
  [finalProfile.includes('label="AniList Token Login"'), "AniList token login settings entry"],
  [fs.existsSync(path.join(root, "app/(app)/(tabs)/(profile)/anilist-login.tsx")), "AniList token login screen"],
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
