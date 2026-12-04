import UIKit
import Capacitor
import CryptoKit
import Network

final class ArchiveBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(ModelDevicePlugin())
    }
}

@objc(ModelDevicePlugin)
final class ModelDevicePlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "ModelDevicePlugin"
    let jsName = "ModelDevice"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "capacity", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "downloadModel", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pauseModel", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "hashModel", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "hashArchive", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "mediaNetwork", returnType: CAPPluginReturnPromise),
    ]
    private let worker = DispatchQueue(label: "com.xingxuji.model")
    private var transfer: IOSModelTransfer?

    @objc func mediaNetwork(_ call: CAPPluginCall) {
        let monitor = NWPathMonitor()
        monitor.pathUpdateHandler = { path in
            monitor.cancel()
            call.resolve(["wifi": path.usesInterfaceType(.wifi), "lowPower": ProcessInfo.processInfo.isLowPowerModeEnabled])
        }
        monitor.start(queue: worker)
    }

    @objc func hashArchive(_ call: CAPPluginCall) {
        guard let path = call.getString("path"),
              path.range(of: #"^\.archive-tmp/[a-fA-F0-9-]{36}\.db$"#, options: .regularExpression) != nil else {
            call.reject("Invalid snapshot database path")
            return
        }
        DispatchQueue.global(qos: .utility).async {
            do {
                let root = try FileManager.default.url(for: .documentDirectory, in: .userDomainMask,
                                                       appropriateFor: nil, create: false)
                let file = try FileHandle(forReadingFrom: root.appendingPathComponent(path))
                defer { try? file.close() }
                var digest = SHA256()
                while let data = try file.read(upToCount: 256 * 1024), !data.isEmpty {
                    digest.update(data: data)
                }
                call.resolve(["sha256": digest.finalize().map { String(format: "%02x", $0) }.joined()])
            } catch { call.reject("无法校验快照文件。") }
        }
    }

    private func modelDirectory() throws -> URL {
        let manager = FileManager.default
        let support = try manager.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                      appropriateFor: nil, create: true)
        var directory = support.appendingPathComponent("archive-models", isDirectory: true)
        try manager.createDirectory(at: directory, withIntermediateDirectories: true)
        var excluded = URLResourceValues()
        excluded.isExcludedFromBackup = true
        try directory.setResourceValues(excluded)
        return directory
    }

    private func modelEntry(_ call: CAPPluginCall) throws -> IOSModelEntry {
        guard let id = call.getString("modelId"),
              let manifest = Bundle.main.url(forResource: "model-manifest", withExtension: "json", subdirectory: "public"),
              let entry = try JSONDecoder().decode(IOSModelManifest.self, from: Data(contentsOf: manifest)).models.first(where: { $0.id == id }) else {
            throw IOSModelError.invalidFile
        }
        return entry
    }

    @objc func capacity(_ call: CAPPluginCall) {
        do {
            let directory = try modelDirectory()
            let capacity = try directory.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey])
            call.resolve([
                "directory": directory.absoluteString,
                "freeBytes": capacity.volumeAvailableCapacityForImportantUsage ?? 0,
                "ramBytes": ProcessInfo.processInfo.physicalMemory,
                "supported": true
            ])
        } catch {
            call.reject("无法读取模型存储空间。")
        }
    }

    @objc func downloadModel(_ call: CAPPluginCall) {
        worker.async {
            guard self.transfer == nil else { call.reject("上一条操作尚未结束，请稍候。"); return }
            do {
                let entry = try self.modelEntry(call)
                let path = try self.modelDirectory().appendingPathComponent("\(entry.id).gguf.part")
                let job = IOSModelTransfer(path: path, entry: entry, worker: self.worker) { [weak self] result in
                    self?.transfer = nil
                    switch result {
                    case .success(let hash): call.resolve(hash.map { ["sha256": $0] } ?? [:])
                    case .failure: call.reject("暂时无法连接模型下载源，请检查网络后重试。")
                    }
                }
                self.transfer = job
                try job.start()
            } catch {
                self.transfer = nil
                call.reject("无法读取模型下载缓存。")
            }
        }
    }

    @objc func pauseModel(_ call: CAPPluginCall) {
        worker.async {
            self.transfer?.pause()
            call.resolve()
        }
    }

    @objc func hashModel(_ call: CAPPluginCall) {
        worker.async {
            do {
                let entry = try self.modelEntry(call)
                let path = try self.modelDirectory().appendingPathComponent("\(entry.id).gguf")
                guard try modelBytes(path) == entry.file_size_bytes else { throw IOSModelError.invalidFile }
                var digest = SHA256()
                try hashModelPrefix(path, count: entry.file_size_bytes, digest: &digest) { count in
                    self.notifyListeners("modelHashProgress", data: ["modelId": entry.id, "bytes": count])
                }
                call.resolve(["sha256": modelHex(digest.finalize())])
            } catch { call.reject("无法校验模型文件，请重新下载。") }
        }
    }
}

private struct IOSModelManifest: Decodable { let models: [IOSModelEntry] }
private struct IOSModelEntry: Decodable {
    let id: String
    let file_size_bytes: UInt64
    let download_url: URL
    let android_download_url: URL
}
private enum IOSModelError: Error { case invalidFile, incompleteDownload }
private let modelBlockSize = 64 * 1024

private func modelBytes(_ url: URL) throws -> UInt64 {
    guard FileManager.default.fileExists(atPath: url.path) else { return 0 }
    let attributes = try FileManager.default.attributesOfItem(atPath: url.path)
    guard let size = attributes[.size] as? NSNumber else { throw IOSModelError.invalidFile }
    return size.uint64Value
}

private func modelHex(_ digest: SHA256.Digest) -> String {
    digest.map { String(format: "%02x", $0) }.joined()
}

private func hashModelPrefix(_ path: URL, count: UInt64, digest: inout SHA256, report: (UInt64) -> Void) throws {
    guard count > 0 else { return }
    let file = try FileHandle(forReadingFrom: path)
    defer { try? file.close() }
    var read: UInt64 = 0
    var reported: UInt64 = 0
    while read < count {
        let length = Int(min(UInt64(modelBlockSize), count - read))
        guard let bytes = try file.read(upToCount: length), !bytes.isEmpty else { throw IOSModelError.invalidFile }
        digest.update(data: bytes)
        read += UInt64(bytes.count)
        if read - reported >= 4 * 1024 * 1024 || read == count {
            report(read)
            reported = read
        }
    }
}

private final class IOSModelTransfer: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    private let path: URL
    private let entry: IOSModelEntry
    private let worker: DispatchQueue
    private let finish: (Result<String?, Error>) -> Void
    private var session: URLSession?
    private var task: URLSessionDataTask?
    private var file: FileHandle?
    private var offset: UInt64 = 0
    private var digest = SHA256()
    private var source = 0
    private var paused = false
    private var writeError: Error?

    init(path: URL, entry: IOSModelEntry, worker: DispatchQueue, finish: @escaping (Result<String?, Error>) -> Void) {
        self.path = path
        self.entry = entry
        self.worker = worker
        self.finish = finish
    }

    func start() throws {
        offset = try modelBytes(path)
        guard offset <= entry.file_size_bytes else { throw IOSModelError.invalidFile }
        try hashModelPrefix(path, count: offset, digest: &digest) { _ in }
        if offset == entry.file_size_bytes { finish(.success(modelHex(digest.finalize()))); return }
        if !FileManager.default.fileExists(atPath: path.path), !FileManager.default.createFile(atPath: path.path, contents: nil) {
            throw IOSModelError.invalidFile
        }
        let handle = try FileHandle(forWritingTo: path)
        try handle.seekToEnd()
        file = handle
        let queue = OperationQueue()
        queue.maxConcurrentOperationCount = 1
        queue.underlyingQueue = worker
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 15
        session = URLSession(configuration: config, delegate: self, delegateQueue: queue)
        requestNext()
    }

    private func requestNext() {
        let sources = [entry.android_download_url, entry.download_url]
        guard source < sources.count, let session = session else { complete(.failure(IOSModelError.incompleteDownload)); return }
        var request = URLRequest(url: sources[source])
        source += 1
        request.setValue("bytes=\(offset)-", forHTTPHeaderField: "Range")
        request.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
        task = session.dataTask(with: request)
        task?.resume()
    }

    func pause() {
        paused = true
        task?.cancel()
    }

    private func complete(_ result: Result<String?, Error>) {
        try? file?.close()
        file = nil
        session?.finishTasksAndInvalidate()
        session = nil
        finish(result)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        let range = "bytes \(offset)-\(entry.file_size_bytes - 1)/\(entry.file_size_bytes)"
        guard let response = response as? HTTPURLResponse,
              response.statusCode == 206 && response.value(forHTTPHeaderField: "Content-Range") == range || response.statusCode == 200 && offset == 0 else {
            completionHandler(.cancel)
            return
        }
        completionHandler(.allow)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        guard !paused, writeError == nil, let file = file else { return }
        do {
            guard offset + UInt64(data.count) <= entry.file_size_bytes else { throw IOSModelError.invalidFile }
            for index in stride(from: 0, to: data.count, by: modelBlockSize) {
                let block = data.prefix(index + modelBlockSize).dropFirst(index)
                try file.write(contentsOf: block)
                digest.update(data: block)
                offset += UInt64(block.count)
            }
        } catch {
            writeError = error
            dataTask.cancel()
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        if paused { complete(.success(nil)) }
        else if let failure = writeError { complete(.failure(failure)) }
        else if offset == entry.file_size_bytes { complete(.success(modelHex(digest.finalize()))) }
        else { requestNext() }
    }
}

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // Override point for customization after application launch.
        return true
    }

    func applicationWillResignActive(_ application: UIApplication) {
        // Sent when the application is about to move from active to inactive state. This can occur for certain types of temporary interruptions (such as an incoming phone call or SMS message) or when the user quits the application and it begins the transition to the background state.
        // Use this method to pause ongoing tasks, disable timers, and invalidate graphics rendering callbacks. Games should use this method to pause the game.
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        // Use this method to release shared resources, save user data, invalidate timers, and store enough application state information to restore your application to its current state in case it is terminated later.
        // If your application supports background execution, this method is called instead of applicationWillTerminate: when the user quits.
    }

    func applicationWillEnterForeground(_ application: UIApplication) {
        // Called as part of the transition from the background to the active state; here you can undo many of the changes made on entering the background.
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        // Restart any tasks that were paused (or not yet started) while the application was inactive. If the application was previously in the background, optionally refresh the user interface.
    }

    func applicationWillTerminate(_ application: UIApplication) {
        // Called when the application is about to terminate. Save data if appropriate. See also applicationDidEnterBackground:.
    }

    func application(_ application: UIApplication,
                     configurationForConnecting connectingSceneSession: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let config = UISceneConfiguration(name: "Default Configuration",
                                          sessionRole: connectingSceneSession.role)
        config.delegateClass = SceneDelegate.self
        return config
    }
}
