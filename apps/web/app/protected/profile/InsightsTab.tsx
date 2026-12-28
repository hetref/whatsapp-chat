"use client";

import { useState } from "react";
import {
  TrendingUp,
  BarChart3,
  Calendar,
  ExternalLink,
  HelpCircle,
  AlertCircle,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { InsightsData, WhatsAppBusinessProfileData } from "./types";
import { getQualityBadgeColor } from "./types";

interface InsightsTabProps {
  metaConnected: boolean;
  insightsData: InsightsData | null;
  insightsLoading: boolean;
  insightsRange: "7d" | "30d" | "90d";
  metaProfile: WhatsAppBusinessProfileData | null;
  onRangeChange: (range: "7d" | "30d" | "90d") => void;
}

export function InsightsTab({
  metaConnected,
  insightsData,
  insightsLoading,
  insightsRange,
  metaProfile,
  onRangeChange,
}: InsightsTabProps) {
  if (!metaConnected) {
    return (
      <div className="rounded-3xl border border-stone-200/80 dark:border-stone-800/80 bg-white/80 dark:bg-stone-900/80 p-6 text-center">
        <AlertCircle className="size-8 text-amber-500 mx-auto mb-2" />
        <p className="text-sm font-semibold text-stone-800 dark:text-stone-200">
          Connect your WhatsApp Account in Setup to unlock delivery insights.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="rounded-2xl border border-stone-200/80 dark:border-stone-800/80 bg-white/80 dark:bg-stone-900/70 p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="size-11 rounded-xl bg-sky-500/10 text-sky-600 dark:text-sky-400 border border-sky-500/20 flex items-center justify-center shrink-0">
            <TrendingUp className="size-5" />
          </div>
          <div>
            <h3 className="text-sm sm:text-base font-semibold text-stone-900 dark:text-stone-100">
              See the complete picture
            </h3>
            <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">
              Track messaging performance, delivery confirmation, and discover tailored recommendations.
            </p>
          </div>
        </div>
        <a
          href="https://business.facebook.com/wa/manage/phone-numbers/"
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-800 text-stone-800 dark:text-stone-200 hover:bg-[#5F7C65]/10 hover:text-[#5F7C65] transition-colors shadow-2xs shrink-0"
        >
          <span>See insights in Meta</span>
          <ExternalLink className="size-3.5" />
        </a>
      </div>

      {/* Quality */}
      <div className="rounded-2xl border border-stone-200/80 dark:border-stone-800/80 bg-white/80 dark:bg-stone-900/70 p-5 shadow-xs space-y-2">
        <h4 className="text-xs font-semibold uppercase tracking-wider text-stone-400">
          Last 30 day quality
        </h4>
        <div className="flex items-center gap-2.5">
          <span
            className={cn(
              "inline-flex items-center gap-1.5 text-xs font-semibold font-mono uppercase px-2.5 py-1 rounded-full border",
              getQualityBadgeColor(insightsData?.quality?.rating || metaProfile?.quality_rating)
            )}
          >
            <span className="size-1.5 rounded-full bg-current animate-pulse" />
            {insightsData?.quality?.rating || metaProfile?.quality_rating || "GREEN"}
          </span>
          <p className="text-xs text-stone-600 dark:text-stone-400">
            {insightsData?.quality?.historyText || "No data to show"}
          </p>
        </div>
      </div>

      {/* Range selector + header */}
      <div className="space-y-2">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h3 className="text-base font-semibold text-stone-900 dark:text-stone-100 flex items-center gap-2">
            <BarChart3 className="size-4 text-[#5F7C65]" />
            <span>Message delivery insights</span>
          </h3>
          <div className="flex items-center gap-2">
            <Calendar className="size-3.5 text-stone-400" />
            <select
              value={insightsRange}
              onChange={(e) => onRangeChange(e.target.value as "7d" | "30d" | "90d")}
              disabled={insightsLoading}
              className="h-8 px-3 text-xs font-medium rounded-lg border border-stone-200/80 dark:border-stone-800 bg-white dark:bg-stone-900 text-stone-800 dark:text-stone-200 shadow-2xs focus:outline-none focus:ring-1 focus:ring-[#5F7C65]"
            >
              <option value="7d">Last 7 Days</option>
              <option value="30d">{insightsData?.dateRange?.label || "Last 30 Days"}</option>
              <option value="90d">Last 90 Days</option>
            </select>
          </div>
        </div>
        <p className="text-[11px] text-stone-400 leading-relaxed">
          Note: All insights data is approximate and may differ from invoices due to data processing variations.
        </p>
      </div>

      {/* Insight Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 items-stretch">
        {/* All Messages */}
        <InsightCard title="All Messages" dotColor="bg-indigo-500">
          <Row label="Messages sent" value={insightsData?.allMessages?.sent ?? 0} />
          <Row label="Messages delivered" value={insightsData?.allMessages?.delivered ?? 0} />
          <Row label="Messages received" value={insightsData?.allMessages?.received ?? 0} />
          <div className="pt-3 border-t border-stone-100 dark:border-stone-800">
            <div className="flex items-center justify-between text-[11px] text-stone-500 mb-1">
              <span>Delivery Rate</span>
              <span className="font-mono font-bold text-[#5F7C65]">
                {insightsData?.allMessages?.deliveryRate ?? 100}%
              </span>
            </div>
            <div className="h-1.5 w-full bg-stone-200/80 dark:bg-stone-800 rounded-full overflow-hidden">
              <div
                className="h-full bg-[#5F7C65] rounded-full"
                style={{ width: `${insightsData?.allMessages?.deliveryRate ?? 100}%` }}
              />
            </div>
          </div>
        </InsightCard>

        {/* Messages Delivered */}
        <InsightCard
          title="Messages Delivered"
          dotColor="bg-emerald-500"
          total={insightsData?.messagesDelivered?.total ?? 0}
        >
          <Row label="Marketing" value={insightsData?.messagesDelivered?.marketing ?? 0} color="text-sky-400" />
          <Row label="Marketing - lite" value={insightsData?.messagesDelivered?.marketingLite ?? 0} color="text-amber-400" />
          <Row label="Utility" value={insightsData?.messagesDelivered?.utility ?? 0} color="text-rose-400" />
          <Row label="Authentication" value={insightsData?.messagesDelivered?.authentication ?? 0} color="text-stone-400" />
          <Row label="Auth - international" value={insightsData?.messagesDelivered?.authenticationInternational ?? 0} color="text-stone-400" />
          <Row label="AI Provider" value={insightsData?.messagesDelivered?.aiProvider ?? 0} color="text-teal-400" />
          <Row label="Service" value={insightsData?.messagesDelivered?.service ?? 0} color="text-emerald-400" />
        </InsightCard>

        {/* Free Messages */}
        <InsightCard
          title="Free Messages Delivered"
          dotColor="bg-sky-500"
          total={insightsData?.freeMessagesDelivered?.total ?? 0}
        >
          <Row label="Free customer service" value={insightsData?.freeMessagesDelivered?.freeCustomerService ?? 0} color="text-sky-400" />
          <Row label="Free entry point" value={insightsData?.freeMessagesDelivered?.freeEntryPoint ?? 0} color="text-indigo-400" />
          <div className="p-3 rounded-xl bg-sky-50 dark:bg-sky-950/30 border border-sky-100 dark:border-sky-900/40 text-[11px] text-sky-800 dark:text-sky-300 mt-2">
            WhatsApp grants 1,000 free service tier conversations per business account each month.
          </div>
        </InsightCard>

        {/* Paid Messages */}
        <InsightCard
          title="Paid Messages Delivered"
          dotColor="bg-purple-500"
          total={
            (insightsData?.paidMessagesDelivered?.marketing ?? 0) +
            (insightsData?.paidMessagesDelivered?.marketingLite ?? 0) +
            (insightsData?.paidMessagesDelivered?.utility ?? 0) +
            (insightsData?.paidMessagesDelivered?.authentication ?? 0) +
            (insightsData?.paidMessagesDelivered?.authenticationInternational ?? 0) +
            (insightsData?.paidMessagesDelivered?.aiProvider ?? 0) +
            (insightsData?.paidMessagesDelivered?.service ?? 0)
          }
        >
          <Row label="Marketing" value={insightsData?.paidMessagesDelivered?.marketing ?? 0} color="text-sky-400" />
          <Row label="Marketing - lite" value={insightsData?.paidMessagesDelivered?.marketingLite ?? 0} color="text-amber-400" />
          <Row label="Utility" value={insightsData?.paidMessagesDelivered?.utility ?? 0} color="text-rose-400" />
          <Row label="Authentication" value={insightsData?.paidMessagesDelivered?.authentication ?? 0} color="text-stone-400" />
          <Row label="Auth - international" value={insightsData?.paidMessagesDelivered?.authenticationInternational ?? 0} color="text-stone-400" />
          <Row label="AI Provider" value={insightsData?.paidMessagesDelivered?.aiProvider ?? 0} color="text-teal-400" />
          <Row label="Service" value={insightsData?.paidMessagesDelivered?.service ?? 0} color="text-emerald-400" />
          <div className="p-3 rounded-xl bg-purple-50 dark:bg-purple-950/30 border border-purple-100 dark:border-purple-900/40 text-[11px] text-purple-800 dark:text-purple-300 mt-2">
            Paid messages are billed based on Meta's conversation-based pricing model by country.
          </div>
        </InsightCard>

        {/* Charges */}
        <InsightCard
          title="Approximate Total Charges"
          dotColor="bg-emerald-600"
          total={insightsData?.approximateTotalCharges?.totalFormatted ?? "₹0.00 INR"}
          totalIsString
        >
          <Row label="Marketing" value={insightsData?.approximateTotalCharges?.marketing ?? "₹ 0.00 INR"} color="text-sky-400" valueIsString />
          <Row label="Marketing - lite" value={insightsData?.approximateTotalCharges?.marketingLite ?? "₹ 0.00 INR"} color="text-amber-400" valueIsString />
          <Row label="Utility" value={insightsData?.approximateTotalCharges?.utility ?? "₹ 0.00 INR"} color="text-rose-400" valueIsString />
          <Row label="Authentication" value={insightsData?.approximateTotalCharges?.authentication ?? "₹ 0.00 INR"} color="text-stone-400" valueIsString />
          <Row label="Auth - international" value={insightsData?.approximateTotalCharges?.authenticationInternational ?? "₹ 0.00 INR"} color="text-stone-400" valueIsString />
          <Row label="AI Provider" value={insightsData?.approximateTotalCharges?.aiProvider ?? "₹ 0.00 INR"} color="text-teal-400" valueIsString />
          <Row label="Service" value={insightsData?.approximateTotalCharges?.service ?? "₹ 0.00 INR"} color="text-emerald-400" valueIsString />
          <div className="p-3 rounded-xl bg-stone-100 dark:bg-stone-800/60 border border-stone-200 dark:border-stone-700/60 text-[11px] text-stone-600 dark:text-stone-400 mt-2">
            Invoiced by Meta directly to your linked Meta Business payment method.
          </div>
        </InsightCard>
      </div>
    </div>
  );
}

// ─── Small helpers ────────────────────────────────────────────────────────────

function InsightCard({
  title,
  dotColor,
  total,
  totalIsString,
  children,
}: {
  title: string;
  dotColor: string;
  total?: number | string;
  totalIsString?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-stone-200/80 dark:border-stone-800/80 bg-white/80 dark:bg-stone-900/70 p-5 shadow-xs space-y-4 flex flex-col justify-between">
      <div>
        <div className="flex items-center justify-between pb-3 border-b border-stone-100 dark:border-stone-800">
          <div className="flex items-center gap-2">
            <span className={`size-2 rounded-full ${dotColor}`} />
            <h4 className="text-sm font-semibold text-stone-900 dark:text-stone-100 flex items-center gap-1.5">
              {title}
              <HelpCircle className="size-3 text-stone-400" />
            </h4>
          </div>
          {total !== undefined && (
            <span className="text-xs font-mono font-bold text-stone-800 dark:text-stone-200">
              {total}
            </span>
          )}
        </div>
        <div className="space-y-2 pt-3 text-xs">{children}</div>
      </div>
    </div>
  );
}

function Row({
  label,
  value,
  color = "text-indigo-400",
  valueIsString,
}: {
  label: string;
  value: number | string;
  color?: string;
  valueIsString?: boolean;
}) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-stone-600 dark:text-stone-400 flex items-center gap-1.5">
        <span className={`${color} font-mono`}>---</span>
        {label}
      </span>
      <span className="font-mono font-semibold text-stone-900 dark:text-stone-100">{value}</span>
    </div>
  );
}
