#!/usr/bin/env bash
# Builds the three small programs the Android app carries inside it, for ONE processor type:
#
#   libffmpeg.so  libffprobe.so   FFmpeg (LGPL build) with the LAME MP3 encoder: joins video and audio, makes MP3s
#   libqjs.so                     QuickJS-ng, a tiny JavaScript engine that YouTube links need
#
# They are ordinary programs that are named lib*.so, because that is the one place Android lets an app
# run its own programs from. Nothing in here is GPL: FFmpeg is configured with --disable-gpl, LAME is
# LGPL and QuickJS-ng is MIT, so the app's own code does not have to be published.
#
# Usage:  scripts/build-android-native.sh <arm64-v8a|x86_64> [output folder]
# Needs:  the Android NDK (the GitHub runner has it), cmake, make, curl, git.
set -euo pipefail

ABI="${1:?usage: build-android-native.sh <arm64-v8a|x86_64> [output folder]}"
OUT="$(realpath -m "${2:-native-out/$ABI}")"
API=29
FFMPEG_TAG="n7.1.6"
QUICKJS_TAG="v0.18.0"
LAME_VERSION="3.100"
LAME_SHA256="ddfe36cab873794038ae2c1210557ad34857a4b6bdc515785d1da9e175b1da1e"
JOBS="$(nproc 2>/dev/null || echo 2)"

NDK="${ANDROID_NDK_LATEST_HOME:-${ANDROID_NDK_HOME:-}}"
if [ -z "$NDK" ] || [ ! -d "$NDK" ]; then
  NDK="$(ls -d "${ANDROID_HOME:-/usr/local/lib/android/sdk}"/ndk/* 2>/dev/null | sort -V | tail -1)"
fi
[ -d "$NDK" ] || { echo "Android NDK not found" >&2; exit 1; }
TC="$NDK/toolchains/llvm/prebuilt/linux-x86_64"

case "$ABI" in
  arm64-v8a) TRIPLE=aarch64-linux-android; FF_ARCH=aarch64; FF_EXTRA="" ;;
  x86_64)    TRIPLE=x86_64-linux-android;  FF_ARCH=x86_64;  FF_EXTRA="--disable-x86asm" ;;
  *) echo "unknown processor type: $ABI" >&2; exit 2 ;;
esac

export CC="$TC/bin/${TRIPLE}${API}-clang"
export CXX="$TC/bin/${TRIPLE}${API}-clang++"
export AR="$TC/bin/llvm-ar" RANLIB="$TC/bin/llvm-ranlib" STRIP="$TC/bin/llvm-strip" NM="$TC/bin/llvm-nm"
# Newer Android versions can use 16 KB memory pages; this keeps the programs loadable on them.
PAGE="-Wl,-z,max-page-size=16384"

WORK="$(mktemp -d)"
cleanup() {
  local code=$?
  if [ "$code" -ne 0 ]; then
    for f in $(find "$WORK" -name config.log 2>/dev/null | head -3); do echo "=== end of $f"; tail -60 "$f"; done
  fi
  rm -rf "$WORK"
}
trap cleanup EXIT
mkdir -p "$OUT"
cd "$WORK"
echo "NDK: $NDK   ABI: $ABI   work: $WORK   jobs: $JOBS"

# fetch <file> <sha256 or -> <url>...   tries each address until one downloads and matches
fetch() {
  local file="$1" sha="$2"; shift 2
  local url
  for url in "$@"; do
    if curl -fsSL --retry 3 --retry-delay 3 --connect-timeout 20 -o "$file" "$url"; then
      if [ "$sha" = "-" ] || echo "$sha  $file" | sha256sum -c - >/dev/null 2>&1; then return 0; fi
      echo "checksum of $url does not match" >&2
    else
      echo "could not download $url" >&2
    fi
  done
  return 1
}

# ---------------------------------------------------------------- LAME (the MP3 encoder, LGPL)
echo "::group::LAME"
fetch lame.tar.gz "$LAME_SHA256" \
  "https://downloads.sourceforge.net/project/lame/lame/$LAME_VERSION/lame-$LAME_VERSION.tar.gz" \
  "https://deb.debian.org/debian/pool/main/l/lame/lame_$LAME_VERSION.orig.tar.gz" \
  "https://fossies.org/linux/misc/lame-$LAME_VERSION.tar.gz"
tar xzf lame.tar.gz
cd "lame-$LAME_VERSION"
# LAME ships an old config.sub that does not know Android; use the one that comes with automake.
for f in config.sub config.guess; do
  for d in /usr/share/automake-*; do [ -f "$d/$f" ] && cp "$d/$f" . || true; done
done
./configure --host="$TRIPLE" --prefix="$WORK/lame-out" --disable-shared --enable-static \
  --disable-frontend --disable-decoder --disable-gtktest --with-pic \
  CFLAGS="-O2 -fPIC" LDFLAGS="$PAGE"
make -j"$JOBS"
make install
cd "$WORK"
echo "::endgroup::"

# ---------------------------------------------------------------- FFmpeg (LGPL build)
echo "::group::FFmpeg"
fetch ffmpeg.tar.gz - "https://github.com/FFmpeg/FFmpeg/archive/refs/tags/$FFMPEG_TAG.tar.gz"
tar xzf ffmpeg.tar.gz
cd "FFmpeg-$FFMPEG_TAG"
# Only what yt-dlp asks for: reading and writing the common containers, AAC and MP3 (encode),
# the audio formats that get converted, and the picture and subtitle formats it converts.
./configure \
  --prefix="$WORK/ffmpeg-out" \
  --enable-cross-compile --target-os=android --arch="$FF_ARCH" \
  --cc="$CC" --cxx="$CXX" --ar="$AR" --nm="$NM" --ranlib="$RANLIB" --strip="$STRIP" \
  --disable-gpl --disable-nonfree --disable-autodetect \
  --disable-doc --disable-debug --disable-network --disable-ffplay \
  --disable-avdevice --disable-postproc \
  --disable-hwaccels --disable-indevs --disable-outdevs \
  --disable-encoders --disable-decoders --disable-filters --disable-protocols \
  --enable-libmp3lame --enable-zlib --enable-pic \
  --enable-encoder=libmp3lame,aac,flac,mjpeg,png,srt,subrip,webvtt,ass,ssa,mov_text,pcm_s16le \
  --enable-decoder=aac,aac_latm,ac3,eac3,mp3,mp3float,mp2,mp2float,vorbis,opus,flac,alac \
  --enable-decoder=pcm_s16le,pcm_s16be,pcm_s24le,pcm_f32le,pcm_u8 \
  --enable-decoder=h264,hevc,vp8,vp9,mpeg4,mjpeg,png,webp,gif,bmp \
  --enable-decoder=webvtt,subrip,srt,ass,ssa,movtext \
  --enable-filter=aresample,aformat,anull,abuffer,abuffersink,buffer,buffersink,format,null,scale,crop,pad,trim,atrim,setpts,asetpts,fps,copy \
  --enable-protocol=file,pipe,fd,data \
  --extra-cflags="-I$WORK/lame-out/include -fPIC" \
  --extra-ldflags="-L$WORK/lame-out/lib $PAGE" \
  $FF_EXTRA
make -j"$JOBS" ffmpeg ffprobe
cp ffmpeg "$OUT/libffmpeg.so"
cp ffprobe "$OUT/libffprobe.so"
{ echo "FFmpeg $FFMPEG_TAG, LAME $LAME_VERSION, built for $ABI"; grep -m1 FFMPEG_CONFIGURATION config.h || true; } > "$OUT/ffmpeg-build.txt"
cd "$WORK"
echo "::endgroup::"

# ---------------------------------------------------------------- QuickJS-ng (JavaScript engine, MIT)
echo "::group::QuickJS-ng"
git clone -q --depth 1 --branch "$QUICKJS_TAG" https://github.com/quickjs-ng/quickjs.git qjs-src
cmake -S qjs-src -B qjs-build \
  -DCMAKE_TOOLCHAIN_FILE="$NDK/build/cmake/android.toolchain.cmake" \
  -DANDROID_ABI="$ABI" -DANDROID_PLATFORM="android-$API" \
  -DCMAKE_BUILD_TYPE=Release -DBUILD_EXAMPLES=OFF \
  -DCMAKE_EXE_LINKER_FLAGS="$PAGE"
cmake --build qjs-build --target qjs_exe -j"$JOBS" || cmake --build qjs-build -j"$JOBS"
QJS="$(find qjs-build -maxdepth 3 -type f -name qjs | head -1)"
[ -n "$QJS" ] || { echo "qjs was not built" >&2; ls -R qjs-build | head -50 >&2; exit 1; }
cp "$QJS" "$OUT/libqjs.so"
echo "QuickJS-ng $QUICKJS_TAG, built for $ABI" > "$OUT/quickjs-build.txt"
echo "::endgroup::"

# ---------------------------------------------------------------- finish
"$STRIP" "$OUT/libffmpeg.so" "$OUT/libffprobe.so" "$OUT/libqjs.so"
ls -la "$OUT"
file "$OUT"/lib*.so 2>/dev/null || true
