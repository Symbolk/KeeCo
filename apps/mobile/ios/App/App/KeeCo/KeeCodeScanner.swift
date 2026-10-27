import UIKit
import AVFoundation

/// Camera UI only: one bounded QR result, no image storage or network access.
final class KeeCodeScanner: UIViewController, AVCaptureMetadataOutputObjectsDelegate {
  private let session = AVCaptureSession()
  private let queue = DispatchQueue(label: "ac.cn.tlaic.keeco.code-camera")
  private var preview: AVCaptureVideoPreviewLayer?
  private var completion: ((String?, String?) -> Void)?
  private var finished = false
  private var backgroundObserver: NSObjectProtocol?

  init(completion: @escaping (String?, String?) -> Void) {
    self.completion = completion
    super.init(nibName: nil, bundle: nil)
    modalPresentationStyle = .fullScreen
  }
  required init?(coder: NSCoder) { nil }

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .black
    let close = UIButton(type: .system)
    close.setTitle("取消", for: .normal)
    close.tintColor = .white
    close.addTarget(self, action: #selector(cancel), for: .touchUpInside)
    close.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(close)
    let title = UILabel()
    title.text = "扫一扫"
    title.textColor = .white
    title.font = .preferredFont(forTextStyle: .headline)
    title.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(title)
    NSLayoutConstraint.activate([
      close.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 16),
      close.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
      close.heightAnchor.constraint(greaterThanOrEqualToConstant: 44),
      close.widthAnchor.constraint(greaterThanOrEqualToConstant: 60),
      title.centerXAnchor.constraint(equalTo: view.centerXAnchor),
      title.centerYAnchor.constraint(equalTo: close.centerYAnchor)
    ])
    backgroundObserver = NotificationCenter.default.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in self?.cancel() }
  }

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    switch AVCaptureDevice.authorizationStatus(for: .video) {
    case .authorized: configure()
    case .notDetermined:
      AVCaptureDevice.requestAccess(for: .video) { [weak self] granted in
        DispatchQueue.main.async {
          guard let self, !self.finished else { return }
          if granted { self.configure() } else { self.finish(nil, "camera_denied") }
        }
      }
    default: finish(nil, "camera_denied")
    }
  }

  private func configure() {
    guard !finished else { return }
    let layer = AVCaptureVideoPreviewLayer(session: session)
    layer.videoGravity = .resizeAspectFill
    layer.frame = view.bounds
    preview = layer
    view.layer.insertSublayer(layer, at: 0)
    queue.async { [self] in
      do {
        guard let camera = AVCaptureDevice.default(for: .video) else { throw ScannerFailure.unavailable }
        let input = try AVCaptureDeviceInput(device: camera)
        let output = AVCaptureMetadataOutput()
        session.beginConfiguration()
        guard session.canAddInput(input), session.canAddOutput(output) else {
          session.commitConfiguration()
          throw ScannerFailure.unavailable
        }
        session.addInput(input)
        session.addOutput(output)
        output.setMetadataObjectsDelegate(self, queue: .main)
        guard output.availableMetadataObjectTypes.contains(.qr) else {
          session.commitConfiguration()
          throw ScannerFailure.unavailable
        }
        output.metadataObjectTypes = [.qr]
        session.commitConfiguration()
        session.startRunning()
      } catch { DispatchQueue.main.async { [weak self] in self?.finish(nil, "camera_unavailable") } }
    }
  }

  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    preview?.frame = view.bounds
    if let orientation = view.window?.windowScene?.interfaceOrientation,
       let connection = preview?.connection, connection.isVideoOrientationSupported {
      switch orientation {
      case .landscapeLeft: connection.videoOrientation = .landscapeLeft
      case .landscapeRight: connection.videoOrientation = .landscapeRight
      case .portraitUpsideDown: connection.videoOrientation = .portraitUpsideDown
      default: connection.videoOrientation = .portrait
      }
    }
  }
  override func viewDidDisappear(_ animated: Bool) {
    super.viewDidDisappear(animated)
    finish(nil, nil)
  }
  func metadataOutput(_ output: AVCaptureMetadataOutput, didOutput metadataObjects: [AVMetadataObject], from connection: AVCaptureConnection) {
    guard let value = (metadataObjects.first as? AVMetadataMachineReadableCodeObject)?.stringValue else { return }
    guard !value.isEmpty, value.utf8.count <= 16000 else { finish(nil, "code_too_large"); return }
    finish(value, nil)
  }
  @objc func cancel() { finish(nil, nil) }
  private func finish(_ value: String?, _ error: String?) {
    guard !finished else { return }
    finished = true
    if let observer = backgroundObserver { NotificationCenter.default.removeObserver(observer); backgroundObserver = nil }
    queue.async { [session] in if session.isRunning { session.stopRunning() } }
    let done = completion
    completion = nil
    dismiss(animated: true) { done?(value, error) }
  }
  private enum ScannerFailure: Error { case unavailable }
}
