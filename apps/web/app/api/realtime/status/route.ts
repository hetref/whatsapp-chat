import { NextResponse } from "next/server";
import { isUpstashRedisConfigured } from "@/lib/realtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET() {
  return NextResponse.json({
    configured: isUpstashRedisConfigured(),
  });
}
