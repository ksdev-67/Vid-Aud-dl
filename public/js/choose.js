// Picking a download option from the server's info, and building the job request.
// Pure functions only (no DOM), so they are easy to test.

export const BATCH_TARGETS = [
  { value: "best", label: "Best available" },
  { value: "1080", label: "Up to 1080p" },
  { value: "720", label: "Up to 720p" },
  { value: "480", label: "Up to 480p" },
  { value: "360", label: "Up to 360p" },
  { value: "audio", label: "Audio only (original)" },
  { value: "mp3-320", label: "MP3 320 kbps" },
  { value: "mp3-192", label: "MP3 192 kbps" },
];

const known = (n) => (Number.isFinite(n) && n > 0 ? n : null);

function preferContainer(options, container) {
  return options.find((o) => o.ext === container) || options[0] || null;
}

export function bestVideo(info, container = "mp4") {
  const list = info.video || [];
  if (!list.length) return null;
  const top = Math.max(...list.map((o) => o.height || 0));
  return preferContainer(list.filter((o) => (o.height || 0) === top), container);
}

export function smallestVideo(info, container = "mp4") {
  const list = (info.video || []).filter((o) => known(o.total_size));
  if (!list.length) {
    const all = info.video || [];
    return all[all.length - 1] || null;
  }
  const min = Math.min(...list.map((o) => o.total_size));
  return preferContainer(list.filter((o) => o.total_size === min), container);
}

export function videoUpTo(info, maxHeight, container = "mp4") {
  const list = info.video || [];
  if (!list.length) return null;
  const fits = list.filter((o) => (o.height || 0) <= maxHeight && (o.height || 0) > 0);
  if (!fits.length) return list[list.length - 1]; // everything is taller: take the smallest
  const top = Math.max(...fits.map((o) => o.height));
  return preferContainer(fits.filter((o) => o.height === top), container);
}

export function bestAudio(info) {
  return (info.audio || [])[0] || null;
}

export function mp3Option(info, bitrate = 320) {
  const list = info.mp3 || [];
  return list.find((o) => o.bitrate === bitrate) || list[0] || null;
}

/** Choose {kind, option} for a preset name: best | smallest | audio. */
export function pickPreset(info, preset, container = "mp4") {
  if (preset === "audio") {
    const a = bestAudio(info);
    if (a) return { kind: "audio", option: a };
    const m = mp3Option(info);
    return m ? { kind: "mp3", option: m } : null;
  }
  if (preset === "smallest") {
    const v = smallestVideo(info, container);
    if (v) return { kind: "video", option: v };
  }
  const v = bestVideo(info, container);
  if (v) return { kind: "video", option: v };
  const a = bestAudio(info);
  if (a) return { kind: "audio", option: a };
  const m = mp3Option(info);
  return m ? { kind: "mp3", option: m } : null;
}

/** Choose for a batch target such as "720" or "mp3-320". */
export function pickTarget(info, target, container = "mp4") {
  if (target === "best") return pickPreset(info, "best", container);
  if (target === "audio") return pickPreset(info, "audio", container);
  if (target.startsWith("mp3-")) {
    const m = mp3Option(info, Number(target.slice(4)));
    return m ? { kind: "mp3", option: m } : null;
  }
  const v = videoUpTo(info, Number(target), container);
  return v ? { kind: "video", option: v } : pickPreset(info, "audio", container);
}

export function findOption(info, kind, key) {
  const list = kind === "video" ? info.video : kind === "audio" ? info.audio : info.mp3;
  return (list || []).find((o) => o.key === key) || null;
}

/** Sizes in bytes: {video, audio, total, estimated}. video/audio are null when not separate. */
export function optionSizes(kind, o) {
  if (!o) return { video: null, audio: null, total: null, estimated: false };
  if (kind === "video") {
    return { video: known(o.video_size), audio: known(o.audio_size), total: known(o.total_size), estimated: !!o.estimated };
  }
  const size = known(o.size);
  return { video: null, audio: size, total: size, estimated: !!o.estimated };
}

export function optionLabels(kind, o) {
  if (kind === "subs") return { quality: "Subtitles", format: "SRT", codecs: "" };
  if (!o) return { quality: "", format: "", codecs: "" };
  if (kind === "video") {
    const codecs = [o.vcodec, o.has_audio ? o.acodec || "Audio" : ""].filter(Boolean).join(" + ");
    return { quality: o.label, format: String(o.ext || "").toUpperCase(), codecs };
  }
  if (kind === "mp3") return { quality: `${o.bitrate} kbps`, format: "MP3", codecs: "Converted" };
  return { quality: o.label, format: String(o.ext || "").toUpperCase(), codecs: o.acodec || "" };
}

/** Request body for POST /api/jobs, plus what the queue shows. */
export function buildJob({ info, kind, option, settings, extra = {} }) {
  const sizes = optionSizes(kind, option);
  const labels = optionLabels(kind, option);
  const sponsor = info.platform === "youtube" && settings.sponsorEnabled
    ? { enabled: true, action: settings.sponsorAction, categories: settings.sponsorCategories }
    : { enabled: false };

  const subs = extra.subtitles || [];
  const options = {
    embed_thumbnail: extra.embedThumbnail ?? settings.embedThumbnail,
    embed_metadata: extra.embedMetadata ?? settings.embedMetadata,
    subtitle_mode: kind === "subs" ? "only" : extra.embedSubs && subs.length ? "embed" : "none",
    subtitle_langs: subs,
    sponsorblock: sponsor,
    filename_template: kind === "video" ? settings.videoTemplate : settings.audioTemplate,
    restrict_filenames: settings.restrictFilenames,
  };

  const job = {
    url: extra.url || info.url,
    title: info.title,
    kind,
    format_id: null,
    audio_format_id: null,
    ext: "",
    mp3_bitrate: null,
    expected_bytes: sizes.total || 0,
    video_bytes: sizes.video || 0,
    audio_bytes: sizes.audio || 0,
    options,
  };
  if (extra.playlistIndex) job.playlist_index = extra.playlistIndex;
  // Format ids from the generic extractor only make sense to the generic extractor.
  if ((extra.generic ?? info.generic) === true) job.generic = true;

  if (kind === "video") {
    job.format_id = option.format_id;
    job.audio_format_id = option.audio_format_id;
    job.ext = option.ext;
  } else if (kind === "audio") {
    job.format_id = option.format_id;
    job.ext = option.ext;
  } else if (kind === "mp3") {
    job.audio_format_id = info.best_audio?.format_id || null;
    job.mp3_bitrate = option.bitrate;
    job.ext = "mp3";
  }

  const view = {
    title: info.title,
    uploader: info.uploader || "",
    duration: info.duration || 0,
    platform: info.platform,
    sourceUrl: job.url,
    thumbnail: info.thumbnail || "",
    thumbnailProxy: info.thumbnail_proxy || "",
    kind,
    quality: labels.quality,
    format: labels.format,
    codecs: labels.codecs,
    sizes,
  };
  return { job, view };
}

/** Short text such as "1080p MP4" for lists. */
export function describe(kind, option) {
  const l = optionLabels(kind, option);
  return [l.quality, l.format].filter(Boolean).join(" ");
}
