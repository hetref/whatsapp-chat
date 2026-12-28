import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth-server";
import { prisma } from "@/lib/prisma";
import { isWhatsAppSetupComplete } from "@/lib/whatsapp-setup";
import { generateFlowJson, validateFlowConfig } from "@/lib/flows/flow-json";
import {
  createFlow,
  isFlowBuilderConfig,
  isRecord,
  listFlows,
} from "@/lib/flows/flow-store";
import {
  createDefaultFlowConfig,
  FLOW_CATEGORIES,
  type FlowCategory,
  type FlowStatus,
} from "@/lib/flows/flow-types";
import {
  generateFlowKeyPair,
  uploadEncryptedFlowKeysToS3,
  registerMetaPublicKey,
} from "@/lib/flows/flow-s3-key";

export const runtime = "nodejs";

export async function GET() {
  try {
    const { userId } = await auth();
    if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!(await isWhatsAppSetupComplete(userId))) {
      return NextResponse.json({ error: "Complete WhatsApp setup to access Flows." }, { status: 403 });
    }
    const flows = await listFlows(userId);

    // Also fetch Meta-published flows if WhatsApp credentials exist
    try {
      const settings = await prisma.userSettings.findUnique({
        where: { id: userId },
        select: { accessToken: true, businessAccountId: true, apiVersion: true },
      });
      if (settings?.accessToken && settings.businessAccountId) {
        const apiVer = settings.apiVersion || "v23.0";
        const metaRes = await fetch(
          `https://graph.facebook.com/${apiVer}/${settings.businessAccountId}/flows?access_token=${settings.accessToken}`
        );
        if (metaRes.ok) {
          const metaData = await metaRes.json();
          const metaFlowList: Array<{ id: string; name: string; status?: string; categories?: string[] }> =
            Array.isArray(metaData.data) ? metaData.data : [];
          const existingMetaIds = new Set(flows.map((f) => f.metaFlowId).filter(Boolean));
          const toStoredFlow = (record: {
            id: string;
            name: string;
            description: string | null;
            category: string;
            status: string;
            metaFlowId: string | null;
            flowJson: unknown;
            screenConfig: unknown;
            createdAt: Date;
            updatedAt: Date;
          }) => ({
            id: record.id,
            name: record.name,
            description: record.description,
            category: record.category as FlowCategory,
            status: record.status as FlowStatus,
            metaFlowId: record.metaFlowId,
            flowJson: isRecord(record.flowJson) ? record.flowJson : {},
            screenConfig: isFlowBuilderConfig(record.screenConfig)
              ? record.screenConfig
              : { screens: [] },
            createdAt: record.createdAt.toISOString(),
            updatedAt: record.updatedAt.toISOString(),
          });

          for (const mf of metaFlowList) {
            const normalizedStatus: FlowStatus =
              mf.status?.toUpperCase() === "DRAFT"
                ? "DRAFT"
                : mf.status?.toUpperCase() === "DEPRECATED"
                  ? "DEPRECATED"
                  : "PUBLISHED";
            const existingFlow = flows.find((f) => f.metaFlowId === mf.id);

            if (existingFlow) {
              if (existingFlow.status !== normalizedStatus) {
                existingFlow.status = normalizedStatus;
                try {
                  await prisma.whatsAppFlow.updateMany({
                    where: { metaFlowId: mf.id, userId },
                    data: { status: normalizedStatus },
                  });
                } catch (updateErr) {
                  console.warn("[Flows GET] Failed to sync status for flow:", mf.id, updateErr);
                }
              }
              continue;
            }

            if (!existingMetaIds.has(mf.id)) {
              const safeName = String(mf.name || "Meta Flow").slice(0, 60);
              const safeCategory = String(mf.categories?.[0] || "OTHER").slice(0, 32) as FlowCategory;
              const fallbackFlow = {
                id: mf.id,
                name: safeName,
                description: `Meta Flow (${safeCategory})`,
                category: safeCategory,
                status: normalizedStatus,
                metaFlowId: mf.id,
                flowJson: {},
                screenConfig: { screens: [] },
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
              };

              try {
                // meta_flow_id has a global unique constraint; avoid triggering P2002 if already synced
                const existingGlobal = await prisma.whatsAppFlow.findUnique({
                  where: { metaFlowId: mf.id },
                });
                if (existingGlobal) {
                  flows.push(existingGlobal.userId === userId ? toStoredFlow(existingGlobal) : fallbackFlow);
                  existingMetaIds.add(mf.id);
                  continue;
                }

                const created = await prisma.whatsAppFlow.create({
                  data: {
                    userId,
                    businessAccountId: settings.businessAccountId,
                    name: safeName,
                    description: `Meta Flow (${safeCategory})`,
                    category: safeCategory,
                    status: normalizedStatus,
                    metaFlowId: mf.id,
                    flowJson: {},
                    screenConfig: { screens: [] },
                  },
                });
                flows.push(toStoredFlow(created));
                existingMetaIds.add(mf.id);
              } catch (createErr) {
                // Handle concurrent GET /api/flows race condition on meta_flow_id
                const racedRecord = await prisma.whatsAppFlow
                  .findUnique({ where: { metaFlowId: mf.id } })
                  .catch(() => null);
                if (racedRecord && racedRecord.userId === userId) {
                  flows.push(toStoredFlow(racedRecord));
                } else {
                  console.warn("[Flows GET] Failed to auto-sync Meta flow into DB:", createErr);
                  flows.push(fallbackFlow);
                }
                existingMetaIds.add(mf.id);
              }
            }
          }
        }
      }
    } catch (metaErr) {
      console.warn("[Flows GET] Failed to fetch Meta flows:", metaErr);
    }

    return NextResponse.json({ success: true, data: flows });
  } catch (error) {
    console.error("[Flows GET] Failed to list flows:", error);
    return NextResponse.json({ error: "Failed to load flows." }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const { userId } = await auth();
    if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!(await isWhatsAppSetupComplete(userId))) {
      return NextResponse.json({ error: "Complete WhatsApp setup to access Flows." }, { status: 403 });
    }

    const body: unknown = await request.json();
    if (!isRecord(body)) return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const description = typeof body.description === "string" ? body.description.trim() : "";
    const category = body.category;
    const screenConfig = body.screenConfig === undefined
      ? createDefaultFlowConfig()
      : body.screenConfig;

    if (!name || name.length > 60) {
      return NextResponse.json({ error: "Flow name must be between 1 and 60 characters." }, { status: 400 });
    }
    if (description.length > 512) {
      return NextResponse.json({ error: "Description must be 512 characters or fewer." }, { status: 400 });
    }
    if (typeof category !== "string" || !FLOW_CATEGORIES.includes(category as FlowCategory)) {
      return NextResponse.json({ error: "Choose a supported Flow category." }, { status: 400 });
    }
    if (!isFlowBuilderConfig(screenConfig)) {
      return NextResponse.json({ error: "Flow screen configuration is invalid." }, { status: 400 });
    }

    const validationErrors = validateFlowConfig(screenConfig, category);
    if (validationErrors.length) {
      return NextResponse.json({ error: "Flow configuration is invalid.", details: validationErrors }, { status: 400 });
    }

    const settings = await prisma.userSettings.findUnique({
      where: { id: userId },
      select: {
        businessAccountId: true,
        accessToken: true,
        phoneNumberId: true,
        apiVersion: true,
      },
    });
    const flow = await createFlow({
      userId,
      businessAccountId: settings?.businessAccountId ?? null,
      name,
      description: description || null,
      category: category as FlowCategory,
      status: "DRAFT",
      flowJson: generateFlowJson(screenConfig),
      screenConfig,
    });

    // Generate RSA-2048 key pair, register original public key on Meta, and store encrypted keys on S3
    try {
      const { privateKeyPem, publicKeyPem } = generateFlowKeyPair();

      if (settings?.accessToken && settings?.phoneNumberId) {
        try {
          await registerMetaPublicKey({
            accessToken: settings.accessToken,
            phoneNumberId: settings.phoneNumberId,
            apiVersion: settings.apiVersion || "v23.0",
            publicKeyPem,
          });
        } catch (metaErr) {
          console.warn("[Flows POST] Meta public key registration warning:", metaErr);
        }
      }

      await uploadEncryptedFlowKeysToS3({
        userId,
        flowId: flow.id,
        privateKeyPem,
        publicKeyPem,
      });
    } catch (keyErr) {
      console.error("[Flows POST] Failed to upload encrypted keys to S3:", keyErr);
    }

    return NextResponse.json({ success: true, data: flow }, { status: 201 });
  } catch (error) {
    console.error("[Flows POST] Failed to create flow:", error);
    return NextResponse.json({ error: "Failed to create flow." }, { status: 500 });
  }
}
