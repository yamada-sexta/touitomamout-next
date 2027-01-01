import { expect, spyOn, test } from "bun:test";
import {
  BufferTarget,
  EncodedVideoPacketSource,
  Mp4OutputFormat,
  Output,
} from "mediabunny";
import ora from "ora";
import { toMetaPost } from "~/types/post";
import * as compression from "~/utils/medias/compress-media";
import { BlueskySynchronizerFactory } from "./index";

const did = "did:plc:abcdefghijklmnopqrstuvwx";
const handle = "test.bsky.social";
const cid = "bafyreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku";

async function postMedia(files: Blob[]) {
  let embed: unknown;
  using server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const path = new URL(req.url).pathname;
      if (path.startsWith("/media/"))
        return new Response(files[Number(path.split("/").pop())]);
      if (path.endsWith("createSession"))
        return Response.json({
          did,
          handle,
          accessJwt: "test",
          refreshJwt: "test",
        });
      if (path.endsWith("getProfile")) return Response.json({ did, handle });
      if (path.endsWith("uploadBlob")) {
        return Response.json({
          blob: {
            $type: "blob",
            ref: { $link: cid },
            mimeType: req.headers.get("content-type"),
            size: (await req.bytes()).length,
          },
        });
      }
      if (path.endsWith("createRecord")) {
        embed = (await req.json()).record.embed;
        return Response.json({
          uri: `at://${did}/app.bsky.feed.post/first`,
          cid,
        });
      }
      return new Response(null, { status: 404 });
    },
  });
  const log = ora({ isSilent: true });
  const sync = await BlueskySynchronizerFactory.create({
    xClient: {} as never,
    db: {} as never,
    slot: 0,
    log,
    env: {
      BLUESKY_INSTANCE: server.url,
      BLUESKY_IDENTIFIER: handle,
      BLUESKY_PASSWORD: "test",
    },
  });
  const tweet = toMetaPost({
    id: "123",
    hashtags: [],
    mentions: [],
    thread: [],
    urls: [],
    sensitiveContent: false,
    photos: [],
    videos: [],
  });
  files.forEach((file, i) => {
    const media = {
      id: String(i),
      url: new URL(`/media/${i}`, server.url).href,
    };
    if (file.type.startsWith("video/"))
      tweet.videos.push({ ...media, preview: "" });
    else tweet.photos.push({ ...media, alt_text: `Photo ${i}` });
  });
  await sync.syncPost!({
    log,
    store: BlueskySynchronizerFactory.STORE_SCHEMA.safeParse(undefined),
    tweet,
  });
  return embed;
}

test("each image uses its uploaded dimensions and keeps its alt text when metadata is missing", async () => {
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAIAAAAECAIAAAArjXluAAAAC0lEQVQI12NgwA0AABwAAcyasDoAAAAASUVORK5CYII=",
    "base64",
  );
  const portrait = new Blob([png], { type: "image/png" });
  const landscape = await new Bun.Image(png).rotate(90).jpeg().blob();
  const resized = await new Bun.Image(png).resize(1, 2).jpeg().blob();
  const compress = spyOn(compression, "compressMedia").mockResolvedValueOnce(
    resized,
  );
  try {
    const embed = await postMedia([
      portrait,
      new Blob(["unknown"], { type: "image/png" }),
      landscape,
    ]);
    expect(embed).toEqual({
      $type: "app.bsky.embed.images",
      images: [
        {
          alt: "Photo 0",
          image: expect.anything(),
          aspectRatio: { width: 1, height: 2 },
        },
        { alt: "Photo 1", image: expect.anything() },
        {
          alt: "Photo 2",
          image: expect.anything(),
          aspectRatio: { width: 4, height: 2 },
        },
      ],
    });
  } finally {
    compress.mockRestore();
  }
});

test("video embeds use the display dimensions of a rotated MP4", async () => {
  // Only the track metadata is needed to check display rotation.
  const target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat(), target });
  output.addVideoTrack(new EncodedVideoPacketSource("vp9"), {
    rotation: 90,
    decoderConfig: {
      codec: "vp09.00.10.08",
      codedWidth: 320,
      codedHeight: 180,
    },
  });
  await output.start();
  await output.finalize();
  const video = new Blob([target.buffer!], { type: "video/mp4" });
  expect(await postMedia([video])).toEqual({
    $type: "app.bsky.embed.video",
    video: expect.anything(),
    aspectRatio: { width: 180, height: 320 },
  });
});

test("unreadable video metadata does not block posting", async () => {
  const video = new Blob(["unknown"], { type: "video/mp4" });
  expect(await postMedia([video])).toEqual({
    $type: "app.bsky.embed.video",
    video: expect.anything(),
  });
});
