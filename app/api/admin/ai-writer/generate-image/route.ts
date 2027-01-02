import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { generateAndUploadImage } from "@/lib/ai/image-generator";
import { GenerateImageSchema, validationMessage } from "@/lib/api-schemas";

export const maxDuration = 300; // 5 min: gpt-image-2 can be slow

/** One look for every image on the site. No text, logos or brand marks, for compliance. */
const IMAGE_STYLE =
  "dark navy blue gradient background (#0a1628 to #1e3a5f), flat vector illustration style, clean geometric shapes, subtle grid lines, glowing cyan and teal accent lines, no text overlays, no logos, no watermarks, professional tech blog aesthetic";

export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const parsed = GenerateImageSchema.safeParse(await req.json());
  if (!parsed.success) {
    return NextResponse.json({ error: validationMessage(parsed.error) }, { status: 400 });
  }
  const { prompt, slug, kind } = parsed.data;

  const result = await generateAndUploadImage(
    `${prompt}\n\nStyle: ${IMAGE_STYLE}`,
    `blog/${slug}/${kind === "cover" ? "cover" : "img"}-${Date.now()}.png`
  );
  if (!result) {
    return NextResponse.json({ error: "Image generation failed" }, { status: 502 });
  }

  return NextResponse.json({ url: result.url });
}
