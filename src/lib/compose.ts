export type ComposeAudioMode = "replace" | "mix" | "add-track";

export function composeRequiresMkv(
  softSubtitle: boolean,
  audioPath: string,
  audioMode: ComposeAudioMode,
): boolean {
  return softSubtitle || (!!audioPath && audioMode === "add-track");
}

export function replaceMediaExtension(path: string, extension: "mp4" | "mkv"): string {
  if (!path) return path;
  const withoutExtension = path.replace(/\.[^./\\]+$/, "");
  return `${withoutExtension}.${extension}`;
}

/** 名字是按视频自动起的（含自动编号），换视频时可以跟着换；用户自己起的名字不动。 */
export function isDefaultComposeOutput(outputPath: string, videoPath: string): boolean {
  const auto = defaultComposeOutputPath(videoPath, false).slice(0, -".mp4".length);
  const stem = outputPath.replace(/\.(mp4|mkv)$/i, "");
  return stem === auto || (stem.startsWith(`${auto}-`) && /^\d+$/.test(stem.slice(auto.length + 1)));
}

export function defaultComposeOutputPath(
  videoPath: string,
  requiresMkv: boolean,
): string {
  const extension = requiresMkv ? "mkv" : "mp4";
  if (!videoPath) return `output.${extension}`;
  return `${videoPath.replace(/\.[^./\\]+$/, "")}-final.${extension}`;
}
