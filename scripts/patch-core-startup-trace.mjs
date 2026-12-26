import fs from "node:fs"
import path from "node:path"

const backend = path.resolve(process.argv[2] || "work/seanime")
const appPath = path.join(backend, "internal/core/app.go")
let source = fs.readFileSync(appPath, "utf8")

if (!source.includes("tenjiStartupTrace")) {
  if (!source.includes('"time"')) {
    const importAnchor = '"sync/atomic"\n'
    if (!source.includes(importAnchor)) throw new Error("Could not add time import to core/app.go")
    source = source.replace(importAnchor, importAnchor + '\t"time"\n')
  }

  const functionAnchor = "func NewApp(configOpts *ConfigOptions, selfupdater *updater.SelfUpdater) *App {"
  if (!source.includes(functionAnchor)) throw new Error("Could not locate core.NewApp")

  const setup = [
    functionAnchor,
    '\ttraceDir := filepath.Join(configOpts.Flags.DataDir, "Tenji-Logs")',
    '\t_ = os.MkdirAll(traceDir, 0700)',
    '\ttenjiStartupTrace := func(stage string) {',
    '\t\tf, err := os.OpenFile(filepath.Join(traceDir, "go-startup.log"), os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0600)',
    '\t\tif err != nil { return }',
    '\t\t_, _ = f.WriteString(time.Now().UTC().Format(time.RFC3339Nano) + " core.NewApp: " + stage + "\\n")',
    '\t\t_ = f.Sync()',
    '\t\t_ = f.Close()',
    '\t}',
    '\ttenjiStartupTrace("entered")'
  ].join("\n")
  source = source.replace(functionAnchor, setup)

  const addBefore = (line, label) => {
    if (source.includes('tenjiStartupTrace("' + label + '")')) return
    const index = source.indexOf(line)
    if (index < 0) throw new Error("Missing core startup point: " + line)
    const lineStart = source.lastIndexOf("\n", index) + 1
    const indent = source.slice(lineStart, index)
    if (!/^\s*$/.test(indent)) throw new Error("Unexpected indentation at core startup point: " + line)
    const trace = indent + 'tenjiStartupTrace("' + label + '")\n'
    source = source.slice(0, lineStart) + trace + source.slice(lineStart)
  }
  const addAfter = (line, label) => {
    const replacement = line + '\n\ttenjiStartupTrace("' + label + '")'
    if (source.includes(replacement)) return
    const index = source.indexOf(line)
    if (index < 0) throw new Error("Missing core startup completion point: " + line)
    source = source.slice(0, index + line.length) + '\n\ttenjiStartupTrace("' + label + '")' + source.slice(index + line.length)
  }

  addBefore("cfg, err := NewConfig(configOpts, logger)", "initializing config")
  addAfter("cfg, err := NewConfig(configOpts, logger)", "config initialized")
  addBefore("database, err := db.NewDatabase(cfg.Data.AppDataDir, cfg.Database.Name, logger)", "initializing database")
  addAfter("database, err := db.NewDatabase(cfg.Data.AppDataDir, cfg.Database.Name, logger)", "database initialized")
  addBefore("fileCacher, err := filecache.NewCacher(cfg.Cache.Dir)", "initializing file cache")
  addBefore("localManager, err := local.NewManager(&local.NewManagerOptions{", "initializing local manager")
  addBefore("offlinePlatform, err := offline_platform.NewOfflinePlatform(localManager, anilistCWRef, logger)", "initializing offline platform")
  addBefore("simulatedPlatform, err := simulated_platform.NewSimulatedPlatform(localManager, anilistCWRef, extensionBankRef, logger, database)", "initializing simulated platform")
  addBefore("app = &App{", "constructing App state")
  addBefore("app.SyncSecurityConfig()", "syncing security config")
  addBefore("app.runMigrations()", "running database migrations")
  addBefore("app.initModulesOnce()", "initializing persistent modules")
  addBefore("app.InitOrRefreshModules()", "initializing settings modules")
  addBefore("LoadCustomSourceExtensions(extensionRepository)", "loading custom source extensions")
  addBefore("app.InitOrRefreshAnilistData()", "initializing AniList data")
  addBefore("app.InitOrRefreshMediastreamSettings()", "initializing media stream settings")
  addBefore("app.InitOrRefreshTorrentstreamSettings()", "initializing torrent stream settings")
  addBefore("app.InitOrRefreshDummyDebridSettings()", "initializing dummy debrid settings")
  addBefore("app.InitOrRefreshDebridSettings()", "initializing debrid settings")
  addBefore("app.performActionsOnce()", "running startup actions")
  addBefore("return app", "NewApp complete")

  if (!source.includes("startupTrace func(string)")) {
    const fieldPattern = /^(\s*)logoutInProgress\s+atomic\.Bool\s*$/m
    if (!fieldPattern.test(source)) throw new Error("Could not add startup trace callback to App: logoutInProgress field not found")
    source = source.replace(fieldPattern, "  const fieldAnchor = "\t\tlogoutInProgress atomic.Bool"
  if (!source.includes("startupTrace func(string)")) {
    if (!source.includes(fieldAnchor)) throw new Error("Could not add startup trace callback to App")
    source = source.replace(fieldAnchor, fieldAnchor + "\n\t\tstartupTrace func(string)")
  }\n$1startupTrace func(string)")
  }
  const callbackAnchor = "\n\tplugin.GlobalAppContext.SetModulesPartial(plugin.AppContextModules{\n\t\tPromptManager:"
  if (!source.includes("app.startupTrace = tenjiStartupTrace")) {
    if (!source.includes(callbackAnchor)) throw new Error("Could not attach startup trace callback to App")
    source = source.replace(callbackAnchor, "\n\tapp.startupTrace = tenjiStartupTrace" + callbackAnchor)
  }
  fs.writeFileSync(appPath, source)
}

const modulesPath = path.join(backend, "internal/core/modules.go")
let modulesSource = fs.readFileSync(modulesPath, "utf8")
if (!modulesSource.includes("func (a *App) traceStartup(")) {
  const functionAnchor = "func (a *App) initModulesOnce() {"
  if (!modulesSource.includes(functionAnchor)) throw new Error("Could not locate initModulesOnce")
  const helper = 'func (a *App) traceStartup(stage string) {\n\tif a.startupTrace != nil { a.startupTrace("initModulesOnce: " + stage) }\n}\n\n'
  modulesSource = modulesSource.replace(functionAnchor, helper + functionAnchor)
  const moduleStages = [
    ["_, _ = util.InitIOSDocumentsDir()", "initialize iOS documents directory"],
    ["a.DiscordPresence = discordrpc_presence.New", "initialize Discord presence"],
    ["a.FillerManager = fillermanager.New", "initialize filler manager"],
    ["a.ContinuityManager = continuity.NewManager", "initialize continuity manager"],
    ["a.PlaybackManager = playbackmanager.New", "initialize playback manager"],
    ["a.TorrentRepository = torrent.NewRepository", "initialize torrent repository"],
    ["availabilitySearch := autoselect.New", "initialize torrent auto-select"],
    ["episodeAvailability := torrent_availability.NewMonitor", "initialize episode availability monitor"],
    ["a.MangaDownloader = manga.NewDownloader", "initialize manga downloader"],
    ["a.VideoCore = videocore.New", "initialize VideoCore"],
    ["a.MpvCore = mpvcore.New", "initialize MpvCore"],
    ["a.NativePlayer = nativeplayer.New", "initialize native player"],
    ["a.MediacoreCoordinator = mediacore.NewCoordinator", "initialize media coordinator"],
    ["a.MediacoreCoordinator.SetupSharedEffects()", "setup media coordinator effects"],
    ["a.MediastreamRepository = mediastream.NewRepository", "initialize media stream repository"],
    ["a.DirectStreamManager = directstream.NewManager", "initialize direct stream manager"],
    ["a.TorrentstreamRepository = torrentstream.NewRepository", "initialize torrent stream repository"],
    ["a.DebridClientRepository = debrid_client.NewRepository", "initialize debrid repository"],
    ["a.AutoDownloader = autodownloader.New", "initialize auto downloader"],
    ["a.AutoScanner = autoscanner.New", "initialize auto scanner"],
    ["a.NakamaManager = nakama.NewManager", "initialize Nakama manager"],
    ["a.PlaylistManager = playlist.NewManager", "initialize playlist manager"],
    ["a.LibraryExplorer = library_explorer.NewLibraryExplorer", "initialize library explorer"]
  ]
  for (const [line, label] of moduleStages) {
    const needle = "\n\t" + line
    const injected = '\n\ta.traceStartup("' + label + '")' + needle
    if (modulesSource.includes(injected)) continue
    if (!modulesSource.includes(needle)) throw new Error("Could not instrument module stage: " + line)
    modulesSource = modulesSource.replace(needle, injected)
  }
  fs.writeFileSync(modulesPath, modulesSource)
}

console.log("Instrumented Seanime core initialization stages.")
