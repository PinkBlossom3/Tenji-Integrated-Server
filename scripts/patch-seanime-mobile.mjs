import fs from "node:fs"
import path from "node:path"

const backend = path.resolve(process.argv[2] || "work/seanime")
const mobileRepo = path.resolve(process.argv[3] || "work/server-mobile")

const goPath = path.join(backend, "mobile/mobile.go")
let go = fs.readFileSync(goPath, "utf8")

if (!go.includes("func StopServer()")) {
    go = go.replace('import (\n\t"embed"', 'import (\n\t"context"\n\t"embed"')
    go = go.replace('\t"strconv"\n)', '\t"strconv"\n\t"sync"\n\t"time"\n)')
    go = go.replace(
        "//go:embed all:web\nvar WebFS embed.FS",
        `//go:embed all:web
var WebFS embed.FS

var serverState struct {
    sync.Mutex
    app *core.App
    shutdown func(context.Context) error
}`
    )
    go = go.replace(
        "echoApp := core.NewEchoApp(app, &WebFS)",
        `echoApp := core.NewEchoApp(app, &WebFS)
        serverState.Lock()
        serverState.app = app
        serverState.shutdown = echoApp.Shutdown
        serverState.Unlock()`
    )
    go += `

// StopServer gracefully stops the embedded HTTP server and releases app resources.
func StopServer() {
    serverState.Lock()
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
    fs.writeFileSync(goPath, go)
}

const swiftPath = path.join(mobileRepo, "modules/seanime-server/ios/SeanimeServerModule.swift")
let swift = fs.readFileSync(swiftPath, "utf8")
swift = swift.replace(
  '  private static func handleFailure(_ reason: String) {',
  '  private static func handleFailure(_ reason: String) {\n    if reason == "server stopped" {\n      lock.lock()\n      serverStarted = false\n      lock.unlock()\n      startedAt = nil\n      setState("stopped", error: nil)\n      return\n    }'
)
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
if (swift.includes(oldStop)) swift = swift.replace(oldStop, newStop)
swift = swift.replace('"canStopWithoutExiting": false', '"canStopWithoutExiting": true')
if (!swift.includes("MobileStopServer()")) throw new Error("Failed to wire graceful Go server shutdown into the iOS module")
fs.writeFileSync(swiftPath, swift)

console.log("Patched Seanime mobile backend and iOS bridge for graceful server shutdown.")
