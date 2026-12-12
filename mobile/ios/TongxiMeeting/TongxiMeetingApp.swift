import SwiftUI
import UIKit
import SafariServices

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    func application(
        _ application: UIApplication,
        configurationForConnecting session: UISceneSession,
        options: UIScene.ConnectionOptions
    ) -> UISceneConfiguration {
        let scene = UISceneConfiguration(name: "Meeting", sessionRole: session.role)
        scene.delegateClass = SceneDelegate.self
        return scene
    }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(
        _ scene: UIScene,
        willConnectTo session: UISceneSession,
        options connectionOptions: UIScene.ConnectionOptions
    ) {
        guard let windowScene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: windowScene)
        let entry = ServerEntryView { [weak self] url in
            guard let presenter = self?.window?.rootViewController,
                  presenter.presentedViewController == nil else { return }
            let browser = SFSafariViewController(url: url)
            browser.dismissButtonStyle = .done
            presenter.present(browser, animated: true)
        }
        window.rootViewController = UIHostingController(rootView: entry)
        self.window = window
        window.makeKeyAndVisible()
    }
}

private struct MeetingAddress {
    let url: URL
    let server: String

    init?(_ input: String) {
        let trimmed = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty,
              !trimmed.contains(where: { $0.isWhitespace }),
              var parts = URLComponents(string: trimmed),
              parts.scheme?.lowercased() == "https",
              let host = parts.host, !host.isEmpty,
              parts.user == nil, parts.password == nil,
              let url = parts.url else { return nil }

        self.url = url
        parts.scheme = "https"
        parts.path = ""
        parts.query = nil
        parts.fragment = nil
        guard let origin = parts.url?.absoluteString else { return nil }
        self.server = origin
    }
}

private struct ServerEntryView: View {
    @AppStorage("meetingServer") private var savedServer = ""
    @State private var address = ""
    let present: (URL) -> Void
    @State private var showError = false
    @FocusState private var editingAddress: Bool

    init(present: @escaping (URL) -> Void) {
        self.present = present
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("https://meet.example.com", text: $address)
                        .accessibilityLabel("服务器地址或邀请链接")
                        .keyboardType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .focused($editingAddress)
                        .submitLabel(.go)
                        .onSubmit(openMeeting)
                    Button(action: openMeeting) {
                        Label("进入会议服务", systemImage: "video.fill")
                    }
                } header: {
                    Text("服务器地址或邀请链接")
                } footer: {
                    Text("使用管理员提供的 HTTPS 地址。局域网开会时，请连接会议服务器所在的网络。")
                }
            }
            .navigationTitle("同席会议")
            .onAppear {
                if address.isEmpty { address = savedServer }
            }
            .alert("请输入有效的 HTTPS 地址", isPresented: $showError) {
                Button("好") { editingAddress = true }
            }
        }
        .tint(Color(red: 0.10, green: 0.38, blue: 0.32))
    }

    private func openMeeting() {
        guard let target = MeetingAddress(address) else {
            showError = true
            return
        }
        editingAddress = false
        savedServer = target.server
        address = target.server
        present(target.url)
    }
}

