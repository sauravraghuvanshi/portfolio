import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { cleanMarkdown } from "@/lib/ai/marker-processing";
import { VOICE } from "@/lib/ai/system-prompt";
import { writeText } from "@/lib/ai/writer";

export const maxDuration = 60;

const INSTRUCTIONS = `You edit my writing for my portfolio. Rewrite the passage I give you, following my instruction. Keep its Markdown, its links and its meaning, and change nothing the instruction does not call for. Never add a fact, story or number that is not in the passage or the instruction. Return only the rewritten passage.

${VOICE}`;

export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { selectedText, feedback, title } = (await req.json()) as {
    selectedText: string;
    feedback: string;
    title?: string;
  };

  if (!selectedText?.trim() || !feedback?.trim()) {
    return NextResponse.json(
      { error: "selectedText and feedback are required" },
      { status: 400 }
    );
  }

  try {
    const rewritten = await writeText(
      INSTRUCTIONS,
      `Article title: ${title ?? ""}\n\nPassage:\n${selectedText}\n\nInstruction:\n${feedback}`
    );
    if (!rewritten.trim()) throw new Error("The writing model returned nothing");
    return NextResponse.json({ rewritten: cleanMarkdown(rewritten) });
  } catch (err) {
    console.error("[rewrite-section] Error:", err);
    return NextResponse.json({ error: "Could not rewrite that passage. Please try again." }, { status: 502 });
  }
}
