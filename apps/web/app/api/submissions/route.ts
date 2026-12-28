import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth-server";
import { prisma } from "@/lib/prisma";
import { getSmtpConfigStatus } from "@/lib/email";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  try {
    const { userId } = await auth();
    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const flowId = searchParams.get("flowId");
    const search = searchParams.get("search")?.trim().toLowerCase();
    const type = searchParams.get("type") || "all"; // 'all' | 'flows' | 'templates'
    const page = Math.max(1, parseInt(searchParams.get("page") || "1", 10));
    const limit = Math.min(100, Math.max(10, parseInt(searchParams.get("limit") || "30", 10)));
    const offset = (page - 1) * limit;

    // Today start timestamp
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    // 1. Fetch user's flows for filtering
    const flows = await prisma.whatsAppFlow.findMany({
      where: { userId },
      select: { id: true, name: true, metaFlowId: true, status: true },
      orderBy: { updatedAt: "desc" },
    });

    // 2. Fetch Flow Submissions
    const flowWhere: any = { userId };
    if (flowId && flowId !== "all") {
      flowWhere.flowId = flowId;
    }

    const [flowTotalCount, flowSubmissionsRaw, todayFlowCount] = await Promise.all([
      prisma.whatsAppFlowSubmission.count({ where: flowWhere }),
      prisma.whatsAppFlowSubmission.findMany({
        where: flowWhere,
        include: {
          flow: { select: { id: true, name: true, metaFlowId: true } },
          contact: { select: { id: true, customName: true, whatsappName: true, phoneNumber: true } },
        },
        orderBy: { submittedAt: "desc" },
        take: type === "templates" ? 0 : 100,
      }),
      prisma.whatsAppFlowSubmission.count({
        where: {
          ...flowWhere,
          submittedAt: { gte: startOfToday },
        },
      }),
    ]);

    // 3. Fetch Template Responses & Button Clicks
    const templateResponsesRaw =
      type === "flows"
        ? []
        : await prisma.message.findMany({
            where: {
              userId,
              isSentByMe: false,
              OR: [
                { messageType: "button" },
                { messageType: "interactive" },
                { content: { startsWith: "[Button" } },
                { content: { startsWith: "[button" } },
                { content: { startsWith: "Quick Reply" } },
              ],
            },
            include: {
              contact: { select: { id: true, customName: true, whatsappName: true, phoneNumber: true } },
            },
            orderBy: { timestamp: "desc" },
            take: 100,
          });

    // Format Flow Submissions
    let flowSubmissions = flowSubmissionsRaw.map((sub) => {
      const contactDisplay =
        sub.contact?.customName ||
        sub.contact?.whatsappName ||
        sub.contactName ||
        sub.contactPhone;

      return {
        id: sub.id,
        type: "flow" as const,
        flowId: sub.flowId,
        flowName: sub.flow?.name || "WhatsApp Flow",
        metaFlowId: sub.flow?.metaFlowId || null,
        contactId: sub.contactId || sub.contact?.id || null,
        contactName: contactDisplay,
        contactPhone: sub.contactPhone || sub.contact?.phoneNumber || "—",
        responseData: (sub.responseData && typeof sub.responseData === "object" ? sub.responseData : {}) as Record<string, unknown>,
        submittedAt: sub.submittedAt.toISOString(),
        messageId: sub.whatsappMessageId,
      };
    });

    // Format Template Responses
    let templateSubmissions = templateResponsesRaw.map((msg) => {
      const contactDisplay =
        msg.contact?.customName ||
        msg.contact?.whatsappName ||
        msg.contact?.phoneNumber ||
        "Contact";

      let parsedMedia: any = null;
      try {
        parsedMedia = typeof msg.mediaData === "string" ? JSON.parse(msg.mediaData) : msg.mediaData;
      } catch {}

      return {
        id: msg.id,
        type: "template" as const,
        templateName: parsedMedia?.template_name || "Template",
        buttonText: msg.content.replace(/^\[button\]\s*/i, "").trim() || msg.content,
        contactId: msg.contactId,
        contactName: contactDisplay,
        contactPhone: msg.contact?.phoneNumber || "—",
        content: msg.content,
        submittedAt: msg.timestamp.toISOString(),
      };
    });

    // Apply text search filtering if provided
    if (search) {
      flowSubmissions = flowSubmissions.filter((s) => {
        const textMatch =
          s.contactName.toLowerCase().includes(search) ||
          s.contactPhone.toLowerCase().includes(search) ||
          s.flowName.toLowerCase().includes(search) ||
          JSON.stringify(s.responseData).toLowerCase().includes(search);
        return textMatch;
      });

      templateSubmissions = templateSubmissions.filter((t) => {
        return (
          t.contactName.toLowerCase().includes(search) ||
          t.contactPhone.toLowerCase().includes(search) ||
          t.buttonText.toLowerCase().includes(search) ||
          t.templateName.toLowerCase().includes(search)
        );
      });
    }

    // Combine for 'all' tab view sorted by timestamp descending
    const combinedAll = [
      ...flowSubmissions.map((f) => ({ ...f, itemType: "flow" as const })),
      ...templateSubmissions.map((t) => ({ ...t, itemType: "template" as const })),
    ].sort((a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime());

    // Paginate combined list
    const paginatedAll = combinedAll.slice(offset, offset + limit);

    const ownerUser = await prisma.user.findUnique({
      where: { id: userId },
      select: { email: true },
    });
    const smtpStatus = getSmtpConfigStatus();

    return NextResponse.json({
      success: true,
      emailNotifications: {
        configured: smtpStatus.configured,
        ownerEmail: ownerUser?.email || null,
        submitterEnabled: process.env.FLOW_SUBMITTER_EMAIL_ENABLED !== "false",
        reason: smtpStatus.configured ? undefined : smtpStatus.reason,
      },
      stats: {
        totalFlowSubmissions: flowTotalCount,
        totalTemplateResponses: templateResponsesRaw.length,
        todayCount: todayFlowCount,
        uniqueFlowsCount: flows.length,
      },
      flows,
      data: {
        all: paginatedAll,
        flowSubmissions,
        templateSubmissions,
      },
      pagination: {
        page,
        limit,
        total: combinedAll.length,
        totalPages: Math.max(1, Math.ceil(combinedAll.length / limit)),
      },
    });
  } catch (error) {
    console.error("[Submissions API GET] Error:", error);
    return NextResponse.json(
      { error: "Failed to load submissions", details: error instanceof Error ? error.message : "Unknown error" },
      { status: 500 }
    );
  }
}

