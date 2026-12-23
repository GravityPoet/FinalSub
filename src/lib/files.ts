export const VIDEO_EXTENSIONS = ["mp4", "mov", "mkv", "webm", "avi", "m4v", "mpeg", "mpg", "ts", "m2ts"];
export const SUBTITLE_EXTENSIONS = ["srt", "vtt", "ass", "ssa", "lrc"];

export const baseName = (path: string) => path.split(/[\\/]/).pop() || path;

export const folderOf = (path: string) => path.replace(/[\\/][^\\/]*$/, "");

export const hasExtension = (path: string, extensions: readonly string[]) => extensions.includes(path.split(".").pop()?.toLowerCase() ?? "");
