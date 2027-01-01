import type { AppBskyEmbedDefs } from "@atproto/api";
import { BlobSource, Input, MATROSKA, MP4, QTFF, WEBM } from "mediabunny";

async function getVideoDimensions(blob: Blob) {
  using input = new Input({
    source: new BlobSource(blob),
    formats: [MP4, QTFF, WEBM, MATROSKA],
  });
  const track = await input.getPrimaryVideoTrack();
  if (!track) return;

  // Display dimensions account for rotation and non-square pixels.
  return {
    width: await track.getDisplayWidth(),
    height: await track.getDisplayHeight(),
  };
}

export async function getAspectRatio(
  blob: Blob,
  kind: "image" | "video",
): Promise<AppBskyEmbedDefs.AspectRatio | undefined> {
  try {
    const dimensions =
      kind === "video"
        ? await getVideoDimensions(blob)
        : await new Bun.Image(blob).metadata();
    if (!dimensions) return;

    const { width, height } = dimensions;
    if (
      Number.isSafeInteger(width) &&
      Number.isSafeInteger(height) &&
      width > 0 &&
      height > 0
    ) {
      return { width, height };
    }
  } catch {
    // Unsupported or unreadable metadata must not prevent publishing.
  }
  return undefined;
}
