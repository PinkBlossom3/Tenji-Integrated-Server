import fs from "node:fs"
import path from "node:path"

const backend = path.resolve(process.argv[2] || "work/seanime")
const mobileRepo = path.resolve(process.argv[3] || "work/server-mobile")

const goPath = path.join(backend, "mobile/mobile.go")
let go = fs.readFileSync(goPath, "utf8")

// Guard against accidentally embedding a trimmed server build that cannot
// serve Tenji's existing torrent-streaming workflow.
const coreApp = fs.readFileSync(path.join(backend, "internal/core/app.go"), "utf8")
const torrentHandlers = fs.readFileSync(path.join(backend, "internal/handlers/torrentstream.go"), "utf8")
const torrentRoutes = fs.readFileSync(path.join(backend, "internal/handlers/routes.go"), "utf8")
const torrentRuntime = fs.readFileSync(path.join(backend, "internal/torrentstream/repository.go"), "utf8")
const torrentStreamFiles = fs.readdirSync(path.join(backend, "internal/torrentstream"))
if (!coreApp.includes('"seanime/internal/torrentstream"') ||
    !coreApp.includes("TorrentstreamRepository") ||
    !torrentHandlers.includes("HandleTorrentstreamServeStream") ||
    !torrentRoutes.includes('"/torrentstream/start"') ||
    !torrentRoutes.includes('"/torrentstream/stream/*"') ||
    !torrentRuntime.includes("InitModules") ||
    !torrentStreamFiles.includes("stream.go") ||
    !go.includes("core.NewApp(") ||
    !go.includes("handlers.InitRoutes(")) {
    throw new Error("The embedded Seanime backend is missing required torrent-streaming runtime components")
}

if (!go.includes("func StopServer()")) {
    go = go.replace('import (\n\t"embed"', 'import (\n\t"context"\n\t"embed"')
    go = go.replace('\t"strconv"\n)', '\t"strconv"\n\t"sync"\n\t"time"\n)')
    go = go.replace(
        "//go:embed all:web\nvar WebFS embed.FS",
        `//go:embed all:web
var WebFS embed.FS

var serverState struct {
    sync.Mutex
    generation uint64
    app *core.App
    shutdown func(context.Context) error
}`
    )

    const startAnchor = "func StartServer(dataDir string, cacheDir string, port int) {\n\tclearFailure()"
    if (!go.includes(startAnchor)) throw new Error("Could not locate StartServer entry point")
    go = go.replace(
        startAnchor,
        "func StartServer(dataDir string, cacheDir string, port int) {\n\tserverState.Lock()\n\tserverState.generation++\n\tgeneration := serverState.generation\n\tserverState.Unlock()\n\tclearFailure()"
    )

    const echoAnchor = "echoApp := core.NewEchoApp(app, &WebFS)"
    if (!go.includes(echoAnchor)) throw new Error("Could not locate Echo server initialization")
    go = go.replace(echoAnchor, echoAnchor)
    const routesAnchor = "handlers.InitRoutes(app, echoApp)"
    if (!go.includes(routesAnchor)) throw new Error("Could not locate route initialization")
    // Keep route construction private until the final, locked startup handoff.

    const runAnchor = "core.RunEchoServer(app, echoApp)"
    if (!go.includes("Publish only after route initialization")) {
        if (!go.includes(runAnchor)) throw new Error("Could not locate Echo server start")
        go = go.replace(
            runAnchor,
            `serverState.Lock()
        if serverState.generation != generation {
            serverState.Unlock()
            app.Cleanup()
            return
        }
        // Publish only after route initialization and while holding the same
        // lock through Echo startup, preventing StopServer from cleaning up
        // this app twice or racing the server's first listen.
        serverState.app = app
        serverState.shutdown = echoApp.Shutdown
        core.RunEchoServer(app, echoApp)
        serverState.Unlock()`
        )
    }

    go += `

// StopServer gracefully stops the embedded HTTP server and releases app resources.
// Incrementing the generation also cancels a StartServer goroutine that has not
// finished initializing yet, preventing a late startup after the user presses Stop.
func StopServer() {
    serverState.Lock()
    serverState.generation++
    shutdown := serverState.shutdown
    app := serverState.app
    serverState.shutdown = nil
    serverState.app = nil
    serverState.Unlock()

    if shutdown != nil {
        ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
        _ = shutdown(ctx)
        cancel()
    }
    if app != nil {
        app.Cleanup()
    }
    reportFailure("server stopped")
}
`
    for (const required of ["func StopServer()", "serverState.generation", "echoApp.Shutdown", "app.Cleanup()", 'reportFailure("server stopped")']) {
        if (!go.includes(required)) throw new Error("Go shutdown patch is incomplete: " + required)
    }
    // Retain the partially initialized app so panic recovery can release it
    // when startup fails before the app is published to StopServer.
    const goroutineAnchor = "go func() {\n\t\tdefer func() {"
    if (!go.includes("var app *core.App")) {
        if (!go.includes(goroutineAnchor)) throw new Error("Could not locate mobile startup goroutine for panic cleanup")
        go = go.replace(goroutineAnchor, "go func() {\n        var app *core.App\n\t\tdefer func() {")
    }
    const recoverAnchor = "if r := recover(); r != nil {\n\t\t\t\twriteCrashReport(\"panic\","
    const recoverReplacement = "if r := recover(); r != nil {\n                if app != nil {\n                    serverState.Lock()\n                    published := serverState.app == app\n                    serverState.Unlock()\n                    if !published {\n                        app.Cleanup()\n                    }\n                }\n\t\t\t\twriteCrashReport(\"panic\","
    if (!go.includes("if !published {")) {
        if (!go.includes(recoverAnchor)) throw new Error("Could not locate panic recovery handler for app cleanup")
        go = go.replace(recoverAnchor, recoverReplacement)
    }
    if (go.includes("app := core.NewApp(")) {
        go = go.replace("app := core.NewApp(", "app = core.NewApp(")
    }
    for (const required of ["var app *core.App", "if !published {", "app = core.NewApp("]) {
        if (!go.includes(required)) throw new Error("Go panic cleanup patch is incomplete: " + required)
    }
    // The embedded server must remain private to the device, even when an
    // existing Seanime config contains a LAN-facing server.host value.
    const flagsAnchor = "flags := core.SeanimeFlags{\n\t\t\tDataDir:          dataDir,"
    if (!go.includes('Host:             "127.0.0.1",')) {
        if (!go.includes(flagsAnchor)) throw new Error("Could not locate Seanime flags for loopback binding")
        go = go.replace(flagsAnchor, "flags := core.SeanimeFlags{\n\t\t\tHost:             \"127.0.0.1\",\n\t\t\tDataDir:          dataDir,")
    }
    if (!go.includes('Host:             "127.0.0.1",')) throw new Error("Embedded Seanime server is not forced to loopback")
    fs.writeFileSync(goPath, go)
}

const swiftPath = path.join(mobileRepo, "modules/seanime-server/ios/SeanimeServerModule.swift")
let swift = fs.readFileSync(swiftPath, "utf8")
const listenerStateAnchor = "  private static var serverStarted = false"
if (!swift.includes("failureListenerStarted")) {
    if (!swift.includes(listenerStateAnchor)) throw new Error("Could not locate Swift server state")
    swift = swift.replace(listenerStateAnchor, listenerStateAnchor + "\n  private static var failureListenerStarted = false")
}
const listenerStartAnchor = `        MobileEnableCrashRecording(crashDirURL.path)
        MobileStartServer(dataDirURL.path, cacheDirURL.path, requestedPort)
        setState("running", error: nil)
        Thread.detachNewThread {
          handleFailure(MobileWaitForFailure())
        }`
const listenerStartReplacement = `        startFailureListenerIfNeeded()
        MobileEnableCrashRecording(crashDirURL.path)
        MobileStartServer(dataDirURL.path, cacheDirURL.path, requestedPort)
        // Startup may fail or the user may press Stop before this async block
        // returns. Never overwrite the newer error/stopped state with running.
        lock.lock()
        if state == "starting" && serverStarted {
          state = "running"
          lastError = nil
        }
        lock.unlock()`
// A repeated start request during initialization must not publish a false
// "running" state. The first startup owns the transition until Go returns.
const duplicateStartAnchor = `    } else {
      setState("running", error: nil)
    }`
if (swift.includes(duplicateStartAnchor)) {
    swift = swift.replace(duplicateStartAnchor, `    } else {
      appendDiagnosticLog("start ignored; server startup already active")
    }`)
} else if (!swift.includes('appendDiagnosticLog("start ignored; server startup already active")')) {
    throw new Error("Could not locate duplicate-start state transition")
}

if (!swift.includes("startFailureListenerIfNeeded()")) {
    if (!swift.includes(listenerStartAnchor)) throw new Error("Could not locate Swift failure listener startup")
    swift = swift.replace(listenerStartAnchor, listenerStartReplacement)
}
const failureAnchor = '  private static func handleFailure(_ reason: String) {'
const stoppedHandler = `  private static func handleFailure(_ reason: String) {
    if reason == "server stopped" {
      lock.lock()
      // A delayed stop notification must not overwrite a newer start.
      let isStillStopping = state == "stopping" || state == "stopped"
      if isStillStopping {
        serverStarted = false
      }
      lock.unlock()
      guard isStillStopping else { return }
      startedAt = nil
      setState("stopped", error: nil)
      return
    }`
if (!swift.includes("startFailureListenerIfNeeded() {")) {
    const listenerHelper = `  private static func startFailureListenerIfNeeded() {
    lock.lock()
    let shouldStart = !failureListenerStarted
    if shouldStart {
      failureListenerStarted = true
    }
    lock.unlock()

    guard shouldStart else { return }
    Thread.detachNewThread {
      // One process-lifetime listener handles failures across stop/restart
      // cycles; spawning one blocking thread per start would leak threads.
      while true {
        handleFailure(MobileWaitForFailure())
      }
    }
  }

  private static func handleFailure(_ reason: String) {`
    if (!swift.includes(failureAnchor)) throw new Error("Could not locate Swift failure handler")
    swift = swift.replace(failureAnchor, listenerHelper)
}
if (!swift.includes('if reason == "server stopped"')) {
    if (!swift.includes(failureAnchor)) throw new Error("Could not locate Swift failure handler")
    swift = swift.replace(failureAnchor, stoppedHandler)
}

const oldStop = `  static func stop() -> [String: Any] {
    setState("stopping", error: nil)
    stopSilentAudio()
    setState("stopped", error: nil)
    startedAt = nil

    DispatchQueue.main.async {
      UIApplication.shared.perform(#selector(URLSessionTask.suspend))
    }

    DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) {
      exit(0)
    }

    return status()
  }`
const newStop = `  static func stop() -> [String: Any] {
    setState("stopping", error: nil)
    MobileStopServer()
    stopSilentAudio()

    lock.lock()
    serverStarted = false
    lock.unlock()

    startedAt = nil
    setState("stopped", error: nil)
    return status()
  }`
if (swift.includes(oldStop)) {
    swift = swift.replace(oldStop, newStop)
} else if (!swift.includes("MobileStopServer()")) {
    throw new Error("Could not safely replace the original iOS stop implementation")
}
swift = swift.replace('"canStopWithoutExiting": false', '"canStopWithoutExiting": true')
for (const required of ["MobileStopServer()", '"canStopWithoutExiting": true', 'if reason == "server stopped"', "startFailureListenerIfNeeded()", "while true"]) {
    if (!swift.includes(required)) throw new Error("Swift shutdown patch is incomplete: " + required)
}
// This Tenji build runs the server only while the app is in the foreground.
// Remove the upstream silent-audio keep-alive implementation entirely.
swift = swift.replace(/^import AVFoundation\n/m, "")
swift = swift.replace(/^  private static var audioPlayer: AVAudioPlayer\?\n/m, "")
swift = swift.replace(/^    try startSilentAudio\(\)\n/m, "")
swift = swift.replace(/^      stopSilentAudio\(\)\n/m, "")
swift = swift.replace(/^    stopSilentAudio\(\)\n/m, "")
swift = swift.replace(/"keepAliveActive": audioPlayer\?\.isPlaying == true/, '"keepAliveActive": false')
swift = swift.replace(/  private static func startSilentAudio\(\) throws \{[\s\S]*?\n  private static var defaultConfig: String \{/m, "  private static var defaultConfig: String {")
if (swift.includes("startSilentAudio") || swift.includes("stopSilentAudio") || swift.includes("audioPlayer") || swift.includes("AVAudioSession") || swift.includes("AVAudioPlayer")) {
    throw new Error("Silent-audio keep-alive removal was incomplete")
}
if (swift.includes("UIApplication.shared.perform(#selector(URLSessionTask.suspend))") || swift.includes("exit(0)")) {
    throw new Error("Forced iOS app suspension/exit remains in the embedded server bridge")
}
swift = swift.replace('DispatchQueue.global(qos: .background).async {', 'DispatchQueue.global(qos: .userInitiated).async {')
fs.writeFileSync(swiftPath, swift)

console.log("Patched Seanime mobile backend with race-safe graceful shutdown and iOS bridge controls.")
