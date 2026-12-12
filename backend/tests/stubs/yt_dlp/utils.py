class YoutubeDLError(Exception):
    pass


class DownloadError(YoutubeDLError):
    pass


class DownloadCancelled(YoutubeDLError):
    pass
