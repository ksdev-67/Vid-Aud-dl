// VidAud configuration. Edit DEFAULT_API_BASE after you deploy the backend.

export const APP_NAME = "VidAud";
export const APP_VERSION = "1.1.0";

export const firebaseConfig = {
  apiKey: "AIzaSyCPSyfT0w07kJ4ucaE5RsH9pwUKemjSdP8",
  authDomain: "ks-anymouse.firebaseapp.com",
  projectId: "ks-anymouse",
  storageBucket: "ks-anymouse.firebasestorage.app",
  messagingSenderId: "1002512339985",
  appId: "1:1002512339985:web:d272b2d3622877672b4db0",
  measurementId: "G-NKH25QG849",
};

// Where the Python backend (backend/) is running, no trailing slash.
// Example for Hugging Face Spaces: "https://kaviru-vidaud-api.hf.space"
// People can also override this in Settings > Server.
// Where the Windows installer and the Android app are published: the downloads repository first,
// then the main repository (older releases live there).
export const DOWNLOADS_REPO = "ksdev-67/Vid-Aud-dl_Downloads";
export const GITHUB_REPO = "ksdev-67/Vid-Aud-dl";

export const DEFAULT_API_BASE = "https://YOUR-SPACE-NAME.hf.space";

export const FIREBASE_SDK = "11.0.2";

// Categories shown in the app. `hosts` is used to spot a link that belongs to a
// different tab. `dropZone` shows the URL-file drop area on an empty page,
// `notice` is the info card above the link box, `web` puts the page in the
// Popular sites / Any site switch, and `generic` forces yt-dlp's generic
// extractor (any page with a video tag, or a .mp4 / .m3u8 file).
export const CATEGORIES = {
  youtube: {
    id: "youtube",
    name: "YouTube",
    icon: "youtube",
    tagline: "Videos, Shorts and playlists",
    placeholder: "Paste a YouTube link",
    fetchLabel: "Fetch",
    hosts: ["youtube.com", "youtu.be", "youtube-nocookie.com"],
    dropZone: true,
  },
  instagram: {
    id: "instagram",
    name: "Instagram",
    icon: "instagram",
    tagline: "Reels, posts and videos",
    placeholder: "Paste an Instagram link",
    fetchLabel: "Fetch",
    hosts: ["instagram.com", "instagr.am"],
    dropZone: true,
  },
  other: {
    id: "other",
    name: "Others",
    icon: "globe",
    tagline: "Facebook, TikTok, X, Vimeo and over a thousand more sites",
    placeholder: "Paste a video link from any site",
    fetchLabel: "Fetch",
    hosts: [],
    dropZone: true,
    web: true,
    notice: {
      icon: "globe",
      title: "Popular streaming sites from all-around the world",
      body: "Supports over 1000+ websites' public videos. For instance TikTok, Facebook, Instagram, Twitter(X), etc.",
    },
  },
  generic: {
    id: "generic",
    name: "Any site",
    icon: "scan",
    tagline: "Download any videos from any sites",
    placeholder: "Paste any video page URL here…",
    fetchLabel: "Fetch the Videos",
    hosts: [],
    dropZone: false,
    web: true,
    generic: true,
    notice: {
      icon: "scan",
      title: "Generic Extractor",
      body: "Supports any public videos with <code>video</code> HTML tag or a file ending in .mp4 or .m3u8",
    },
  },
};
