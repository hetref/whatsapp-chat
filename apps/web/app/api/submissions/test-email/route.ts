import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth-server";
import { prisma } from "@/lib/prisma";
import { getSmtpConfigStatus, sendFlowSubmissionEmails } from "@/lib/email";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  try {
    const { userId } = await auth();
    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const smtp = getSmtpConfigStatus();
    if (!smtp.configured) {
      return NextResponse.json(
        {
          error:
            smtp.reason ||
            "SMTP_USER and SMTP_PASS are not configured yet. Add your email and app password in apps/api/.env and apps/web/.env.",
        },
        { status: 400 }
      );
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { email: true, name: true },
    });

    const body = await request.json().catch(() => ({}));
    const targetEmail =
      typeof body?.recipientEmail === "string" && body.recipientEmail.trim()
        ? body.recipientEmail.trim()
        : user?.email;

    if (!targetEmail) {
      return NextResponse.json(
        { error: "Your account does not have an email address configured." },
        { status: 400 }
      );
    }

    const result = await sendFlowSubmissionEmails({
      flowName: "Test Flow Notification",
      ownerEmail: targetEmail,
      ownerName: user?.name || "WaChat User",
      contactName: "Test Contact",
      contactPhone: "+91 9999999999",
      responseData: {
        name: "Sample Respondent",
        email: targetEmail,
        status: "Completed",
      },
      submittedAt: new Date(),
    });

    if (!result.ownerSent) {
      return NextResponse.json(
        { error: result.errors?.[0] || "Failed to send test email." },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      sentTo: targetEmail,
      message: `Test flow completion email sent to ${targetEmail}`,
    });
  } catch (error) {
    console.error("[Submissions Test Email POST] Error:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to send test email.",
      },
      { status: 500 }
    );
  }
}

