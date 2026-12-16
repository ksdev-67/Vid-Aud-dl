# Third-party software in VidAud

VidAud starts these programs and libraries. Each keeps its own licence.

| Software | Licence | Where it is used |
| --- | --- | --- |
| yt-dlp | The Unlicense | Reads links and downloads (Windows, Android) |
| FFmpeg | Android: LGPL 2.1 or later (no GPL or non-free parts). Windows: GPL 3 (build from yt-dlp/FFmpeg-Builds) | Merges video and audio, converts to MP3 and M4A. It is a separate program the app starts. |
| LAME | LGPL 2.1 | MP3 encoding on Android |
| QuickJS-ng | MIT | JavaScript runtime for YouTube (Android) |
| Deno | MIT | JavaScript runtime for YouTube (Windows) |
| Python | PSF licence | The downloader (Windows, Android) |
| Chaquopy | MIT | Runs Python on Android |
| Tauri | MIT or Apache-2.0 | The Windows app window |

Source for the FFmpeg and LAME builds: the build recipe is `scripts/build-android-native.sh` (Android) and `scripts/build-server-bundle.ps1` (Windows) in this repository; the upstream source is at https://ffmpeg.org and https://lame.sourceforge.io.
