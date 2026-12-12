# Tongxi Meeting

![Illustration of the same Tongxi Meeting video call on a desktop monitor and a smartphone](docs/readme-banner.webp)

Tongxi Meeting is a self-hosted video conferencing app with a Windows 10/11 x64 client and mobile access. The app imposes no meeting time limit. Once the Linux server is deployed, participants on the local network can continue meeting without an internet connection.

[Download for Windows, Android, and iOS](https://github.com/Yong-Q/meeting/releases/latest) · [Deploy on Linux](deploy/README.md) · [50-participant video load test](deploy/validation/v1.1-pressure/README.md)

Windows users can download the x64 installer, and Android users can install the APK. The iOS release includes an Xcode project, an app for the iOS Simulator, and an unsigned IPA for physical devices. You can also add the meeting site to your iPhone home screen from Safari. Use the same server address and account on each device to access the meetings and materials available to you.

## Start your first meeting

1. Deploy the service on a Linux host that participants can reach. The deployment guide covers domain names, certificates, ports, and startup commands for internet and LAN access. The first build downloads dependencies. For offline deployment, import the container images in advance. [Linux deployment guide](deploy/README.md)
2. Download the Windows x64 installer from GitHub Releases and run it. The installer installs the app for the current user and is unsigned. Open Tongxi Meeting from the Start menu and enter the HTTPS address provided by your administrator. You can change it later under **Meeting → Server Settings**. [Windows downloads](https://github.com/Yong-Q/meeting/releases/latest)
3. Register an account and set a password. To host a meeting, sign in, enter a topic and the meeting creation key provided by your administrator, and preview your devices if needed. Select **Create and Join Meeting**, then **Copy Invite Link**. Participants can open the link on a phone or computer and join with their own accounts.
4. Use the microphone and camera controls to manage your audio and video. On desktop, you can also share an entire screen or a window. The host can remove participants and end the meeting.

## Schedule meetings, invite participants, and collaborate

Select **Schedule Meeting** in the lobby and enter a topic and local start time. After saving, copy the invitation link or select **Invite Participants** and enter a username. Recipients can preview the topic and start time from the link, then sign in to join. Invitations sent by username also appear under **Received Invitations** in the lobby. The host can start a scheduled meeting early or cancel it. Other participants can join once the host starts the meeting.

For an instant meeting, copy the invitation link or invite users by username from the **Participants** panel. Use the meeting toolbar to turn on your microphone or camera or share your screen. Select **Raise Hand** to request the floor. The host can review raised hands in order and lower them from the participant list. Submit written questions in **Q&A**. The host's replies are visible to everyone in the meeting.

Use **Files** to share or download meeting materials. The limit is 50 MiB per file and 500 MiB per meeting. Phone users can select files from their devices, and participants can download the original files. Shared files are stored in the server's data volume and are included when that volume is backed up. Participants start screen or window sharing from the desktop client. Phone users can view the shared screen.

Use the account menu to change your password or sign out. Contact your deployment administrator if you need a password reset. [Account API documentation](server/API.md)

## Use the same account on multiple devices

After deploying version 1.2 of the server, give Windows, Android, and iPhone users the same HTTPS address. The address must be reachable from the phone, and the phone must trust the server's certificate. Sign in with the same account on each device to access the same scheduled meetings, invitations, and materials. Each account has a separate inbox. If a participant is removed and has no other valid membership record for the meeting, that account loses access to its materials.

Open **My Meeting History** in the lobby to see chat messages, published notes, Q&A, and files from meetings you attended. You can download the original files after a meeting ends. If a meeting is still running, select **Join on This Device** to continue on another device. When switching devices, mute the microphone and speakers on the device you are leaving to avoid feedback.

On Android, install the app and enter the server address. On iPhone, open the same address in Safari, choose **Share → Add to Home Screen**, and turn on **Open as Web App**. Launch the app from its icon and sign in with the same account if prompted. [Apple's Safari instructions](https://support.apple.com/guide/iphone/open-as-web-app-iphea86e5236/27/ios/27)

## Generate meeting notes with AI

The host can grant an integration permission to read chat messages and notes and write draft minutes from the AI panel. The integration sends the meeting text to a model selected by the deployment administrator. The host reviews the generated draft before publishing it. The example works with a model hosted on the local network or a service that implements the Chat Completions API. [AI API and integration example](server/API.md)

## Testing and building

The local browser integration test used two Chromium sessions with simulated cameras and microphones. It covered joining a meeting, receiving media, chatting, sharing a screen, rejoining after a refresh, and ending the meeting as host. The mobile layout was checked in a narrow browser viewport. A separate media load test ran for about 90 seconds with 50 Chromium participants using simulated devices. [Browser integration results](validation/browser-integration.txt) · [Media load log](deploy/validation/local-load.log) · [50-participant test results](deploy/validation/v1.1-pressure/README.md)

To rebuild the Windows installer, install Python 3.8+ and NSIS 3 on a Linux build machine, then run:

```sh
python3 desktop/build-windows.py
```

The builder verifies the Electron runtime's SHA-256 checksum and preserves an existing installer with the same name. Use a new release directory or a fresh copy of the source to rebuild.

The Linux deployment bundle preserves the repository layout and includes the frontend, server, container configuration, and AI integration example. The Windows client connects to the administrator's deployment, so updates to the meeting page can be deployed with the server.

## Downloads and license

GitHub Releases provides files for Windows, Android, iOS, and the Linux server. Installing the IPA on a physical iPhone requires Apple signing. You can also use Safari to add the meeting site to your home screen. [Get the latest release](https://github.com/Yong-Q/meeting/releases/latest)

Tongxi Meeting's original code and assets are available under the **PolyForm Noncommercial License 1.0.0**. Commercial use requires separate permission from the rights holder. [License](LICENSE) · [Third-party notices](THIRD_PARTY.md)
