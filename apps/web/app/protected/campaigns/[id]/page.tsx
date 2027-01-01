"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  Activity,
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  Loader2,
  MessageSquare,
  MousePointerClick,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  TrendingUp,
  UserX,
  Workflow,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Toaster, toast } from "@/components/ui/toast";
import { useCampaignRealtime } from "@/hooks/use-campaign-realtime";
import {
  formatDateTime,
  formatDuration,
  formatFieldLabel,
  type CampaignAnalyticsData,
  type CampaignRecipientItem,
} from "@/lib/campaigns/types";

const FILTER_TABS = [
  { key: "ALL", label: "All" },
  { key: "FORM_SUBMITTED", label: "Converted (Submitted)" },
  { key: "INTERESTED_PENDING", label: "Interested · No Form" },
  { key: "INTERESTED_WARM", label: "Warm" },
  { key: "INTERESTED_DROPPED", label: "Dropped Off" },
  { key: "NOT_INTERESTED", label: "Not Interested" },
  { key: "REPLIED_OTHER", label: "Replied (Other)" },
  { key: "NO_REPLY", label: "No Reply" },
  ...["ACCEPTED", "HELD", "UNCONFIRMED", "SKIPPED"].map((key) => ({ key, label: key.toLowerCase() })),
  { key: "FAILED", label: "Failed" },
];

const OUTCOME_BADGE: Record<string, { label: string; className: string }> = {
  FORM_SUBMITTED: {
    label: "Form Submitted",
    className: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30",
  },
  FLOW_SENT: {
    label: "Interested · Form Sent",
    className: "bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30",
  },
  INTERESTED: {
    label: "Interested",
    className: "bg-teal-500/15 text-teal-700 dark:text-teal-300 border-teal-500/30",
  },
  NOT_INTERESTED: {
    label: "Not Interested",
    className: "bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30",
  },
  REPLIED_OTHER: {
    label: "Replied (Other)",
    className: "bg-purple-500/15 text-purple-700 dark:text-purple-300 border-purple-500/30",
  },
  NO_REPLY: {
    label: "No Reply",
    className: "bg-stone-500/10 text-stone-600 dark:text-stone-400 border-stone-500/20",
  },
};

export default function CampaignAnalyticsPage() {
  const params = useParams<{ id: string }>();
  const campaignId = params.id;
  const [reportLink, setReportLink] = useState("");
  const [linkBusy, setLinkBusy] = useState(false);
  async function manageLink(action: "create" | "revoke") {
    if (
      !window.confirm(
        action === "create"
          ? "Replace any previous link? Anyone with the new link can see aggregate counts for seven days."
          : "Revoke the current client link?",
      )
    )
      return;
    setLinkBusy(true);
    try {
      const response = await fetch("/api/campaigns/" + campaignId + "/report-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      if (!response.ok) throw Error();
      const data = await response.json();
      setReportLink(data.token ? location.origin + "/campaign-report.html#" + data.token : "");
      toast(data.token ? "Report link created. Share it privately." : "Report link revoked.", "success");
    } catch {
      toast("Could not confirm the link change. Check your connection.", "error");
    } finally {
      setLinkBusy(false);
    }
  }

  const [analytics, setAnalytics] = useState<CampaignAnalyticsData | null>(null);
  const [recipients, setRecipients] = useState<CampaignRecipientItem[]>([]);
  const [pagination, setPagination] = useState({ page: 1, pageSize: 25, total: 0, totalPages: 1 });
  const [filter, setFilter] = useState("ALL");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState(false);
  const [selectedLead, setSelectedLead] = useState<CampaignRecipientItem | null>(null);
  const [loadingTimeline, setLoadingTimeline] = useState(false);
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dispatchingRef = useRef(false);

  const loadAnalytics = useCallback(async () => {
    try {
      const res = await fetch(`/api/campaigns/${campaignId}/analytics`, { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to load analytics");
      setAnalytics(json.data);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not load analytics", "error");
    }
  }, [campaignId]);

  const loadRecipients = useCallback(async () => {
    try {
      const qs = new URLSearchParams({
        filter,
        page: String(page),
        pageSize: "25",
      });
      if (search.trim()) qs.set("search", search.trim());
      const res = await fetch(`/api/campaigns/${campaignId}/recipients?${qs.toString()}`, {
        cache: "no-store",
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to load recipients");
      setRecipients(json.data?.recipients || []);
      setPagination(json.data?.pagination || { page: 1, pageSize: 25, total: 0, totalPages: 1 });
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not load recipients", "error");
    }
  }, [campaignId, filter, page, search]);

  const refreshAll = useCallback(async () => {
    setLoading(true);
    await Promise.all([loadAnalytics(), loadRecipients()]);
    setLoading(false);
  }, [loadAnalytics, loadRecipients]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  const triggerDispatch = useCallback(async () => {
    if (dispatchingRef.current) return;
    dispatchingRef.current = true;
    try {
      const res = await fetch(`/api/campaigns/${campaignId}/dispatch`, { method: "POST" });
      if (res.ok) {
        await Promise.all([loadAnalytics(), loadRecipients()]);
      }
    } catch {
      // ignore background poll errors; next poll will retry
    } finally {
      dispatchingRef.current = false;
    }
  }, [campaignId, loadAnalytics, loadRecipients]);

  const needsDispatch = Boolean(
    analytics?.campaign.live && (analytics.campaign.status === "SENDING" || (analytics.funnel?.flowQueued ?? 0) > 0),
  );

  useEffect(() => {
    if (!needsDispatch || document.hidden) return;
    void triggerDispatch();
  }, [needsDispatch, triggerDispatch]);

  useEffect(() => {
    const intervalMs = needsDispatch ? 8000 : 15000;
    const timer = setInterval(() => {
      if (document.hidden) return;
      if (needsDispatch) {
        void triggerDispatch();
      } else {
        void loadAnalytics();
        void loadRecipients();
      }
    }, intervalMs);
    return () => clearInterval(timer);
  }, [needsDispatch, triggerDispatch, loadAnalytics, loadRecipients]);

  // Live Upstash Realtime updates (throttled so burst sends don't hammer the API)
  const { status: realtimeStatus } = useCampaignRealtime({
    campaignId,
    enabled: Boolean(campaignId),
    onUpdate: () => {
      if (refreshTimerRef.current) return;
      refreshTimerRef.current = setTimeout(() => {
        refreshTimerRef.current = null;
        void loadAnalytics();
        void loadRecipients();
      }, 1200);
    },
  });

  useEffect(() => {
    return () => {
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
    };
  }, []);

  const handleLifecycleAction = async (action: "launch" | "pause" | "retry-failed") => {
    if (
      action === "launch" &&
      !window.confirm(
        "Release wave " +
          analytics?.campaign.wave +
          " with " +
          analytics?.campaign.wavePending +
          " pending phones for live dispatch?",
      )
    )
      return;
    setBusyAction(true);
    try {
      const res = await fetch(`/api/campaigns/${campaignId}/${action}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmWave: analytics?.campaign.wave }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `Action failed`);
      toast(
        action === "pause"
          ? "Campaign paused"
          : action === "retry-failed"
            ? `Re-queued ${json.requeued} failed recipients`
            : "Campaign started",
        "success",
      );
      await refreshAll();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Action failed", "error");
    } finally {
      setBusyAction(false);
    }
  };

  const openLeadTimeline = async (recipient: CampaignRecipientItem) => {
    setSelectedLead(recipient);
    setLoadingTimeline(true);
    try {
      const res = await fetch(`/api/campaigns/${campaignId}/recipients/${recipient.id}/events`, {
        cache: "no-store",
      });
      const json = await res.json();
      if (res.ok && json.data) {
        setSelectedLead(json.data);
      }
    } catch {
      // keep summary view
    } finally {
      setLoadingTimeline(false);
    }
  };

  const outcomeSegments = useMemo(() => {
    if (!analytics) return [];
    const o = analytics.outcomes;
    const total =
      o.formSubmitted +
      o.interestedWarm +
      o.interestedDropped +
      o.notInterested +
      o.repliedOther +
      o.noReply +
      o.failed;
    const pct = (n: number) => (total > 0 ? Math.round((n / total) * 1000) / 10 : 0);
    return [
      {
        key: "FORM_SUBMITTED",
        label: "Converted (Submitted)",
        count: o.formSubmitted,
        pct: pct(o.formSubmitted),
        color: "bg-emerald-600",
      },
      {
        key: "INTERESTED_WARM",
        label: "Interested · Warm",
        count: o.interestedWarm,
        pct: pct(o.interestedWarm),
        color: "bg-sky-500",
      },
      {
        key: "INTERESTED_DROPPED",
        label: "Interested · Dropped",
        count: o.interestedDropped,
        pct: pct(o.interestedDropped),
        color: "bg-amber-500",
      },
      {
        key: "NOT_INTERESTED",
        label: "Not Interested",
        count: o.notInterested,
        pct: pct(o.notInterested),
        color: "bg-rose-500",
      },
      {
        key: "REPLIED_OTHER",
        label: "Replied (Other)",
        count: o.repliedOther,
        pct: pct(o.repliedOther),
        color: "bg-purple-500",
      },
      { key: "NO_REPLY", label: "No Reply", count: o.noReply, pct: pct(o.noReply), color: "bg-stone-400" },
      { key: "FAILED", label: "Failed", count: o.failed, pct: pct(o.failed), color: "bg-red-700" },
    ];
  }, [analytics]);

  const maxTimelineSent = useMemo(() => {
    if (!analytics?.timeline?.length) return 1;
    return Math.max(1, ...analytics.timeline.map((t) => Math.max(t.sent, t.clicked, t.submitted)));
  }, [analytics]);

  if (loading && !analytics) {
    return (
      <div className="flex-1 flex items-center justify-center gap-2 text-sm text-stone-500">
        <Loader2 className="size-5 animate-spin text-[#5F7C65]" />
        Loading campaign analytics…
      </div>
    );
  }

  if (!analytics) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-3 p-6">
        <AlertCircle className="size-8 text-red-500" />
        <p className="text-sm font-medium">Campaign not found.</p>
        <Button asChild variant="outline" size="sm">
          <Link href="/protected/campaigns">Back to Campaigns</Link>
        </Button>
      </div>
    );
  }

  const { campaign, funnel, rates, timing } = analytics;
  const deliveryFilter = ["FAILED", "ACCEPTED", "HELD", "UNCONFIRMED", "SKIPPED"].includes(filter);
  const exportHref =
    "/api/campaigns/" +
    campaign.id +
    "/export" +
    (filter === "ALL" ? "" : "?" + (deliveryFilter ? "deliveryStatus" : "outcome") + "=" + filter);

  return (
    <div className="flex-1 min-h-0 overflow-y-auto">
      <Toaster />
      <div className="max-w-7xl mx-auto p-4 md:p-8 space-y-6">
        {/* Header */}
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <Button asChild variant="ghost" size="sm" className="-ml-2 mb-1 gap-1.5 text-stone-500">
              <Link href="/protected/campaigns">
                <ArrowLeft className="size-4" />
                Back to Campaigns
              </Link>
            </Button>
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">{campaign.name}</h1>
              <Badge variant="outline" className="text-xs font-semibold">
                {campaign.status}
              </Badge>
              {realtimeStatus === "connected" && (
                <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                  <span className="size-2 rounded-full bg-emerald-500 animate-pulse" />
                  Live
                </span>
              )}
            </div>
            <p className="text-xs text-stone-500 mt-1 flex items-center gap-2 flex-wrap">
              <span className="font-mono bg-stone-100 dark:bg-stone-900 px-2 py-0.5 rounded">
                {campaign.templateName}
              </span>
              <span>Drop-off cutoff: {campaign.followUpDelayHours}h</span>
              {campaign.webhookUrl && <span>· Webhook connected</span>}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(campaign.status === "SENDING" || campaign.status === "SCHEDULED") && (
              <Button
                variant="outline"
                size="sm"
                disabled={busyAction}
                onClick={() => void handleLifecycleAction("pause")}
                className="gap-1.5 rounded-xl"
              >
                <Pause className="size-4" /> Pause
              </Button>
            )}
            {(campaign.status === "PAUSED" || (campaign.status === "DRAFT" && funnel.pending > 0)) && (
              <Button
                size="sm"
                disabled={busyAction || !campaign.live}
                onClick={() => void handleLifecycleAction("launch")}
                className="gap-1.5 rounded-xl bg-[#2D583F] hover:bg-[#234631] text-white"
              >
                <Play className="size-4" />{" "}
                {campaign.wavePending ? "Release wave " + campaign.wave : "Finish wave review"}
              </Button>
            )}
            {funnel.failed > 0 && (
              <Button
                variant="outline"
                size="sm"
                disabled={busyAction}
                onClick={() => void handleLifecycleAction("retry-failed")}
                className="gap-1.5 rounded-xl"
              >
                <RotateCcw className="size-4" /> Review temporary retries
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={() => void refreshAll()} className="gap-1.5 rounded-xl">
              <RefreshCw className="size-4" /> Refresh
            </Button>
            <Button asChild size="sm" className="gap-1.5 rounded-xl bg-[#2D583F] hover:bg-[#234631] text-white">
              <a href={exportHref}>
                <Download className="size-4" /> Export CSV
              </a>
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="font-semibold">Client report</span>
          <Button variant="outline" size="sm" disabled={linkBusy} onClick={() => void manageLink("create")}>
            Create 7-day link
          </Button>
          <Button variant="ghost" size="sm" disabled={linkBusy} onClick={() => void manageLink("revoke")}>
            Revoke link
          </Button>
          <span className="text-xs text-stone-500">Counts only. Creating a link replaces the previous one.</span>
          {reportLink && (
            <input
              aria-label="Private client link"
              readOnly
              value={reportLink}
              onFocus={(e) => e.target.select()}
              className="w-full rounded-lg border p-2 text-xs"
            />
          )}
        </div>

        {/* KPI Cards */}
        <section className="rounded-2xl border border-stone-200 dark:border-stone-800 p-5 space-y-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {!campaign.live && <span className="text-amber-700">Live sending disabled</span>}
            <h2 className="font-semibold">
              Wave {campaign.wave} · {campaign.wavePending} pending
            </h2>
            <a
              className="underline underline-offset-4"
              href={"/api/campaigns/" + campaign.id + "/export?view=students"}
            >
              Download student coverage
            </a>
          </div>
          {campaign.pauseReason && (
            <p role="status" className="text-amber-700 dark:text-amber-400">
              {campaign.pauseReason}
            </p>
          )}
          <p>
            {campaign.health?.phone
              ? "Phone quality " + campaign.health.phone + " · Estimated capacity " + campaign.health.remaining
              : "Sender health unverified"}{" "}
            {campaign.health?.checkedAt && " · " + formatDateTime(campaign.health.checkedAt)}
          </p>
          <p>
            {funnel.outstanding} awaiting confirmation or dispatch · {funnel.accepted} accepted · {funnel.held} held ·{" "}
            {funnel.unconfirmed} uncertain · {funnel.failed} failed · {funnel.skipped} skipped
          </p>
          <p>
            {analytics.coverage.students} student records · {analytics.coverage.all} reached on every listed phone ·{" "}
            {analytics.coverage.partial} partially reached · {analytics.coverage.none} without delivery confirmation
          </p>
          <p>
            {funnel.flowQueued} Flows queued · {funnel.flowFailed} failed or uncertain
          </p>
          <p className="text-xs text-stone-500">
            Completion means dispatch finished. Delivery counts include read receipts. Delivery rate uses all eligible
            phones.
          </p>
        </section>
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
          <div className="rounded-2xl border border-stone-200/80 dark:border-stone-800 bg-white dark:bg-[#131915] p-4">
            <div className="flex items-center justify-between text-[11px] font-medium text-stone-500">
              <span>Sent</span>
              <Send className="size-3.5 text-stone-400" />
            </div>
            <p className="text-2xl font-bold mt-1">{funnel.sent}</p>
            <p className="text-[11px] text-stone-500">of {funnel.total}</p>
          </div>

          <div className="rounded-2xl border border-stone-200/80 dark:border-stone-800 bg-white dark:bg-[#131915] p-4">
            <div className="flex items-center justify-between text-[11px] font-medium text-stone-500">
              <span>Delivered</span>
              <CheckCircle2 className="size-3.5 text-sky-500" />
            </div>
            <p className="text-2xl font-bold mt-1">{funnel.delivered}</p>
            <p className="text-[11px] text-sky-600 dark:text-sky-400 font-medium">{rates.deliveryRate}% rate</p>
          </div>

          <div className="rounded-2xl border border-stone-200/80 dark:border-stone-800 bg-white dark:bg-[#131915] p-4">
            <div className="flex items-center justify-between text-[11px] font-medium text-stone-500">
              <span>Read</span>
              <Eye className="size-3.5 text-indigo-500" />
            </div>
            <p className="text-2xl font-bold mt-1">{funnel.read}</p>
            <p className="text-[11px] text-indigo-600 dark:text-indigo-400 font-medium">
              {rates.readRate}% of delivered
            </p>
          </div>

          <div className="rounded-2xl border border-stone-200/80 dark:border-stone-800 bg-white dark:bg-[#131915] p-4">
            <div className="flex items-center justify-between text-[11px] font-medium text-stone-500">
              <span>Interested</span>
              <MousePointerClick className="size-3.5 text-teal-600" />
            </div>
            <p className="text-2xl font-bold mt-1">{funnel.interested}</p>
            <p className="text-[11px] text-teal-700 dark:text-teal-400 font-medium">{rates.interestRate}% rate</p>
          </div>

          <div className="rounded-2xl border border-stone-200/80 dark:border-stone-800 bg-white dark:bg-[#131915] p-4">
            <div className="flex items-center justify-between text-[11px] font-medium text-stone-500">
              <span>Form Filled</span>
              <Workflow className="size-3.5 text-emerald-600" />
            </div>
            <p className="text-2xl font-bold mt-1 text-emerald-700 dark:text-emerald-400">{funnel.formSubmitted}</p>
            <p className="text-[11px] text-emerald-700 dark:text-emerald-400 font-medium">
              {rates.flowCompletionRate}% completion
            </p>
          </div>

          <div className="rounded-2xl border border-stone-200/80 dark:border-stone-800 bg-white dark:bg-[#131915] p-4">
            <div className="flex items-center justify-between text-[11px] font-medium text-stone-500">
              <span>Conversion</span>
              <TrendingUp className="size-3.5 text-[#2D583F]" />
            </div>
            <p className="text-2xl font-bold mt-1 text-[#2D583F] dark:text-[#8EAE95]">{rates.overallConversionRate}%</p>
            <p className="text-[11px] text-stone-500">Med click: {formatDuration(timing.medianTimeToClickSec)}</p>
          </div>
        </div>

        {/* Funnel + Mutually Exclusive Outcome Breakdown */}
        <div className="grid lg:grid-cols-2 gap-5">
          {/* Cumulative Funnel */}
          <div className="rounded-2xl border border-stone-200/80 dark:border-stone-800 bg-white dark:bg-[#131915] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold text-sm">Conversion Funnel (Cumulative)</h2>
              <span className="text-[11px] text-stone-500">
                Med submit: {formatDuration(timing.medianTimeToSubmitSec)}
              </span>
            </div>
            <div className="space-y-3">
              {[
                { label: "Total Audience", count: funnel.total, color: "bg-stone-500" },
                { label: "Sent", count: funnel.sent, color: "bg-stone-700 dark:bg-stone-400" },
                { label: "Delivered", count: funnel.delivered, color: "bg-sky-600" },
                { label: "Read", count: funnel.read, color: "bg-indigo-600" },
                { label: "Interested (Tapped Button)", count: funnel.interested, color: "bg-teal-600" },
                { label: "Enquiry Flow Sent", count: funnel.flowSent, color: "bg-blue-600" },
                { label: "Enquiry Form Submitted", count: funnel.formSubmitted, color: "bg-emerald-600" },
              ].map((row) => {
                const widthPct =
                  funnel.total > 0 ? Math.max(row.count > 0 ? 3 : 0, Math.round((row.count / funnel.total) * 100)) : 0;
                const share = funnel.total > 0 ? Math.round((row.count / funnel.total) * 1000) / 10 : 0;
                return (
                  <div key={row.label} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium">{row.label}</span>
                      <span className="font-mono text-[11px]">
                        {row.count} <span className="text-stone-400">({share}%)</span>
                      </span>
                    </div>
                    <div className="h-2.5 rounded-full bg-stone-100 dark:bg-stone-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${row.color}`}
                        style={{ width: `${widthPct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Mutually Exclusive Outcome Breakdown */}
          <div className="rounded-2xl border border-stone-200/80 dark:border-stone-800 bg-white dark:bg-[#131915] p-5 space-y-4">
            <h2 className="font-semibold text-sm">Outcome Breakdown (Exact Status)</h2>
            <div className="h-4 rounded-full overflow-hidden flex bg-stone-100 dark:bg-stone-800">
              {outcomeSegments.map(
                (seg) =>
                  seg.count > 0 && (
                    <div
                      key={seg.key}
                      className={`${seg.color} h-full transition-all`}
                      style={{ width: `${seg.pct}%` }}
                      title={`${seg.label}: ${seg.count} (${seg.pct}%)`}
                    />
                  ),
              )}
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              {outcomeSegments.map((seg) => (
                <button
                  key={seg.key}
                  type="button"
                  onClick={() => {
                    setFilter(seg.key);
                    setPage(1);
                  }}
                  className="flex items-center justify-between p-2.5 rounded-xl border border-stone-200/70 dark:border-stone-800 hover:border-[#5F7C65]/50 text-left text-xs transition-colors"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className={`size-2.5 rounded-full shrink-0 ${seg.color}`} />
                    <span className="truncate">{seg.label}</span>
                  </div>
                  <span className="font-mono font-semibold shrink-0 ml-2">
                    {seg.count} <span className="text-stone-400 font-normal">({seg.pct}%)</span>
                  </span>
                </button>
              ))}
            </div>
            <p className="text-[11px] text-stone-500 leading-relaxed">
              Note: Static WhatsApp Flows report form <strong>submissions</strong> (not form opens). Leads who tapped
              &ldquo;Interested&rdquo; and received the Flow without submitting are tracked as <em>Warm</em> (&lt;
              {campaign.followUpDelayHours}h) or <em>Dropped</em> ({campaign.followUpDelayHours}h+).
            </p>
          </div>
        </div>

        {/* Button Breakdown & Activity Timeline */}
        <div className="grid lg:grid-cols-2 gap-5">
          <div className="rounded-2xl border border-stone-200/80 dark:border-stone-800 bg-white dark:bg-[#131915] p-5 space-y-3">
            <h2 className="font-semibold text-sm flex items-center gap-2">
              <MousePointerClick className="size-4 text-[#5F7C65]" />
              Button Click Breakdown
            </h2>
            {analytics.buttonBreakdown.length === 0 ? (
              <p className="text-xs text-stone-500 py-4">No button clicks recorded yet.</p>
            ) : (
              <div className="space-y-2.5">
                {analytics.buttonBreakdown.map((b) => (
                  <div
                    key={b.label}
                    className="flex items-center justify-between p-2.5 rounded-xl bg-stone-50 dark:bg-stone-900/60 text-xs"
                  >
                    <span className="font-medium">&ldquo;{b.label}&rdquo;</span>
                    <span className="font-mono font-semibold">
                      {b.count} <span className="text-stone-400 font-normal">({b.percentage}%)</span>
                    </span>
                  </div>
                ))}
              </div>
            )}

            <div className="pt-3 border-t border-stone-100 dark:border-stone-800 space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-stone-500">Rules Triggered</p>
              {analytics.ruleBreakdown.map((r) => (
                <div key={r.id} className="flex items-center justify-between text-xs">
                  <span className="truncate text-stone-600 dark:text-stone-300">{r.name}</span>
                  <Badge variant="outline" className="text-[10px] font-mono shrink-0">
                    {r.triggeredCount}x → {r.actionType}
                  </Badge>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-2xl border border-stone-200/80 dark:border-stone-800 bg-white dark:bg-[#131915] p-5 space-y-3">
            <h2 className="font-semibold text-sm flex items-center gap-2">
              <Activity className="size-4 text-[#5F7C65]" />
              Hourly Activity
            </h2>
            {analytics.timeline.length === 0 ? (
              <p className="text-xs text-stone-500 py-4">Activity will appear here once messages start sending.</p>
            ) : (
              <div className="flex items-end gap-1.5 h-40 pt-4 overflow-x-auto">
                {analytics.timeline.slice(-24).map((t) => {
                  const hSent = Math.round((t.sent / maxTimelineSent) * 100);
                  const hClick = Math.round((t.clicked / maxTimelineSent) * 100);
                  const hSub = Math.round((t.submitted / maxTimelineSent) * 100);
                  return (
                    <div
                      key={t.bucket}
                      className="flex flex-col items-center gap-1 min-w-[28px]"
                      title={`${new Date(t.bucket).toLocaleString()} — Sent: ${t.sent}, Clicked: ${t.clicked}, Submitted: ${t.submitted}`}
                    >
                      <div className="flex items-end gap-0.5 h-28">
                        <div
                          className="w-2 rounded-t bg-stone-400/70"
                          style={{ height: `${Math.max(t.sent ? 6 : 0, hSent)}%` }}
                        />
                        <div
                          className="w-2 rounded-t bg-sky-500"
                          style={{ height: `${Math.max(t.clicked ? 6 : 0, hClick)}%` }}
                        />
                        <div
                          className="w-2 rounded-t bg-emerald-600"
                          style={{ height: `${Math.max(t.submitted ? 6 : 0, hSub)}%` }}
                        />
                      </div>
                      <span className="text-[9px] text-stone-400 font-mono">{new Date(t.bucket).getHours()}:00</span>
                    </div>
                  );
                })}
              </div>
            )}
            <div className="flex items-center gap-4 text-[11px] text-stone-500">
              <span className="flex items-center gap-1">
                <span className="size-2 rounded-full bg-stone-400" /> Sent
              </span>
              <span className="flex items-center gap-1">
                <span className="size-2 rounded-full bg-sky-500" /> Clicked
              </span>
              <span className="flex items-center gap-1">
                <span className="size-2 rounded-full bg-emerald-600" /> Submitted
              </span>
            </div>
          </div>
        </div>

        {/* Recipients & Enquiry Answers Table */}
        <section className="rounded-2xl border border-stone-200/80 dark:border-stone-800 bg-white dark:bg-[#131915] p-5 space-y-4">
          <div className="flex flex-col md:flex-row gap-3 md:items-center justify-between">
            <h2 className="font-semibold text-base">Recipients & Enquiry Leads ({pagination.total})</h2>
            <div className="relative sm:w-72">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-3.5 text-stone-400" />
              <Input
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Search phone, name, button..."
                className="pl-8 h-9 text-xs rounded-xl"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {FILTER_TABS.map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => {
                  setFilter(tab.key);
                  setPage(1);
                }}
                className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-all ${
                  filter === tab.key
                    ? "bg-[#2D583F] text-white border-[#2D583F]"
                    : "bg-stone-50 dark:bg-stone-900 border-stone-200 dark:border-stone-800 text-stone-600 dark:text-stone-300 hover:border-[#5F7C65]"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="overflow-x-auto rounded-xl border border-stone-200 dark:border-stone-800">
            <table className="w-full text-xs">
              <thead className="bg-stone-50 dark:bg-stone-900 text-left">
                <tr>
                  <th className="p-3 font-semibold">Lead / Phone</th>
                  <th className="p-3 font-semibold">Delivery</th>
                  <th className="p-3 font-semibold">Outcome</th>
                  <th className="p-3 font-semibold">Variables / Reply</th>
                  <th className="p-3 font-semibold">Enquiry Details</th>
                  <th className="p-3 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100 dark:divide-stone-800">
                {recipients.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="p-10 text-center text-stone-500">
                      No recipients match this filter.
                    </td>
                  </tr>
                ) : (
                  recipients.map((r) => {
                    const outBadge = OUTCOME_BADGE[r.outcome] || OUTCOME_BADGE.NO_REPLY;
                    const rd = r.flowSubmission?.responseData || {};
                    const rdEntries = Object.entries(rd).filter(([k]) => k !== "flow_token" && k !== "flowToken");
                    const varValues = r.variables?.body ? Object.entries(r.variables.body) : [];

                    return (
                      <tr key={r.id} className="hover:bg-stone-50/60 dark:hover:bg-stone-900/30">
                        <td className="p-3">
                          <p className="font-semibold">{r.contactName || "—"}</p>
                          <p className="font-mono text-[11px] text-stone-500">{r.phoneNumber}</p>
                        </td>
                        <td className="p-3">
                          <span className="font-mono text-[11px] font-medium flex items-center gap-1">
                            {r.deliveryStatus === "FAILED" && <XCircle className="size-3.5 text-red-500" />}
                            {r.deliveryStatus}
                            <span className="text-xs">
                              W{r.wave} / B{r.batch} · {r.attempts} attempts {r.flowStatus && " · Flow " + r.flowStatus}
                            </span>
                          </span>
                          {r.errorMessage && (
                            <p className="text-[10px] text-red-600 max-w-[180px] truncate" title={r.errorMessage}>
                              {r.errorMessage}
                            </p>
                          )}
                        </td>
                        <td className="p-3">
                          <Badge variant="outline" className={`text-[10px] font-semibold ${outBadge.className}`}>
                            {outBadge.label}
                          </Badge>
                          {r.clickedButton && (
                            <p className="text-[10px] text-stone-500 mt-1">Button: &ldquo;{r.clickedButton}&rdquo;</p>
                          )}
                        </td>
                        <td className="p-3 max-w-[200px]">
                          {varValues.length > 0 && (
                            <p className="text-[11px] text-stone-600 dark:text-stone-300 truncate">
                              {varValues.map(([k, v]) => `{{${k}}}: ${v}`).join(", ")}
                            </p>
                          )}
                          {r.lastReplyText && (
                            <p className="text-[11px] italic text-stone-500 truncate mt-0.5">
                              &ldquo;{r.lastReplyText}&rdquo;
                            </p>
                          )}
                        </td>
                        <td className="p-3 max-w-[240px]">
                          {rdEntries.length > 0 ? (
                            <div className="space-y-0.5">
                              {rdEntries.slice(0, 3).map(([k, v]) => (
                                <p key={k} className="text-[11px] truncate">
                                  <span className="text-stone-500">{formatFieldLabel(k)}:</span>{" "}
                                  <span className="font-medium">
                                    {typeof v === "object" ? JSON.stringify(v) : String(v)}
                                  </span>
                                </p>
                              ))}
                              {rdEntries.length > 3 && (
                                <span className="text-[10px] text-[#2D583F] dark:text-[#8EAE95]">
                                  +{rdEntries.length - 3} more…
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="text-stone-400">—</span>
                          )}
                        </td>
                        <td className="p-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => void openLeadTimeline(r)}
                              className="h-7 text-[11px] rounded-lg px-2"
                            >
                              Timeline
                            </Button>
                            <Button
                              asChild
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7 rounded-lg"
                              title="Open Chat"
                            >
                              <Link href={`/protected?phone=${r.phoneNumber.replace(/\D/g, "")}`}>
                                <MessageSquare className="size-3.5 text-[#5F7C65]" />
                              </Link>
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {pagination.totalPages > 1 && (
            <div className="flex items-center justify-between text-xs pt-1">
              <span className="text-stone-500">
                Page {pagination.page} of {pagination.totalPages} ({pagination.total} total)
              </span>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => p - 1)}
                  className="h-8 text-xs rounded-lg"
                >
                  Previous
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page >= pagination.totalPages}
                  onClick={() => setPage((p) => p + 1)}
                  className="h-8 text-xs rounded-lg"
                >
                  Next
                </Button>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Per-Lead Event Timeline Dialog */}
      <Dialog open={Boolean(selectedLead)} onOpenChange={(open) => !open && setSelectedLead(null)}>
        <DialogContent className="sm:max-w-xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {selectedLead?.contactName || selectedLead?.phoneNumber}
            </DialogTitle>
            <DialogDescription className="font-mono text-xs">
              {selectedLead?.phoneNumber} · {selectedLead?.deliveryStatus} · {selectedLead?.outcome}
            </DialogDescription>
          </DialogHeader>

          {selectedLead && (
            <div className="space-y-4">
              <div className="space-y-1 text-xs break-all">
                <p>{selectedLead.links?.map((l) => l.studentId + " (" + l.role + ")").join(", ")}</p>
                <p>
                  Template ID {selectedLead.outboundMessageId || "Pending"} · Flow ID{" "}
                  {selectedLead.flowMessageId || "Pending"}
                </p>
                <p>
                  Decision {selectedLead.decision || "No decision"} · Flow {selectedLead.flowStatus || "None"}
                </p>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={async () => {
                    if (!window.confirm("Record this phone as opted out across your campaigns?")) return;
                    const res = await fetch(
                      "/api/campaigns/" + campaign.id + "/recipients/" + selectedLead.id + "/suppress",
                      { method: "POST" },
                    );
                    if (!res.ok) {
                      toast("Could not record opt-out", "error");
                      return;
                    }
                    setSelectedLead(null);
                    void refreshAll();
                  }}
                >
                  Record opt-out
                </Button>
              </div>
              {selectedLead.flowSubmission?.responseData && (
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-50/40 dark:bg-emerald-950/20 p-3.5 space-y-2">
                  <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
                    <Workflow className="size-4" /> Enquiry Form Submission
                  </p>
                  <dl className="grid sm:grid-cols-2 gap-2 text-xs">
                    {Object.entries(selectedLead.flowSubmission.responseData)
                      .filter(([k]) => k !== "flow_token" && k !== "flowToken")
                      .map(([k, v]) => (
                        <div key={k}>
                          <dt className="text-[10px] uppercase text-stone-500">{formatFieldLabel(k)}</dt>
                          <dd className="font-medium break-words">
                            {typeof v === "object" ? JSON.stringify(v) : String(v ?? "—")}
                          </dd>
                        </div>
                      ))}
                  </dl>
                </div>
              )}

              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-stone-500 flex items-center gap-1.5">
                  <Clock className="size-3.5" /> Event Timeline
                </p>
                {loadingTimeline ? (
                  <div className="flex items-center gap-2 text-xs text-stone-500 py-4">
                    <Loader2 className="size-4 animate-spin" /> Loading timeline…
                  </div>
                ) : selectedLead.events && selectedLead.events.length > 0 ? (
                  <ol className="space-y-2 border-l-2 border-stone-200 dark:border-stone-800 pl-4 ml-1">
                    {selectedLead.events.map((ev) => (
                      <li key={ev.id} className="relative text-xs">
                        <span className="absolute -left-[21px] top-1 size-2.5 rounded-full bg-[#2D583F]" />
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold">{ev.eventType.replace(/_/g, " ")}</span>
                          <span className="text-[10px] text-stone-500 font-mono">{formatDateTime(ev.occurredAt)}</span>
                        </div>
                        {ev.payload && Object.keys(ev.payload).length > 0 && (
                          <pre className="mt-1 p-2 rounded-lg bg-stone-100 dark:bg-stone-900 text-[10px] overflow-x-auto">
                            {JSON.stringify(ev.payload, null, 2)}
                          </pre>
                        )}
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="text-xs text-stone-500 flex items-center gap-1.5">
                    <UserX className="size-4" /> No events recorded yet.
                  </p>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
