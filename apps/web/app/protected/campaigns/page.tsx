"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  BarChart3,
  CheckCircle2,
  Clock,
  Download,
  Loader2,
  Megaphone,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Send,
  Trash2,
  TrendingUp,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Toaster, toast } from "@/components/ui/toast";
import {
  formatDateTime,
  type CampaignListItem,
  type CampaignStatus,
} from "@/lib/campaigns/types";

const STATUS_BADGE: Record<CampaignStatus, { label: string; className: string }> = {
  DRAFT: {
    label: "Draft",
    className: "bg-stone-100 text-stone-700 border-stone-200 dark:bg-stone-800 dark:text-stone-300 dark:border-stone-700",
  },
  SCHEDULED: {
    label: "Scheduled",
    className: "bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800",
  },
  SENDING: {
    label: "Sending",
    className: "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800",
  },
  PAUSED: {
    label: "Paused",
    className: "bg-orange-50 text-orange-700 border-orange-200 dark:bg-orange-950/40 dark:text-orange-300 dark:border-orange-800",
  },
  COMPLETED: {
    label: "Completed",
    className: "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800",
  },
  CANCELLED: {
    label: "Cancelled",
    className: "bg-stone-100 text-stone-600 border-stone-200 dark:bg-stone-900 dark:text-stone-400 dark:border-stone-800",
  },
  FAILED: {
    label: "Failed",
    className: "bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-800",
  },
};

export default function CampaignsPage() {
  const [campaigns, setCampaigns] = useState<CampaignListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [search, setSearch] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadCampaigns = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (statusFilter !== "ALL") params.set("status", statusFilter);
      if (search.trim()) params.set("search", search.trim());
      const res = await fetch(`/api/campaigns?${params.toString()}`, { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to load campaigns");
      setCampaigns(Array.isArray(json.data) ? json.data : []);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not load campaigns", "error");
    } finally {
      setLoading(false);
    }
  }, [statusFilter, search]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadCampaigns();
    }, 150);
    return () => clearTimeout(timer);
  }, [loadCampaigns]);

  const summary = useMemo(() => {
    const totalReached = campaigns.reduce(
      (sum, c) => sum + (c.stats?.deliveredCumulative || 0),
      0
    );
    const totalConverted = campaigns.reduce((sum, c) => sum + (c.stats?.formSubmitted || 0), 0);
    const totalInterested = campaigns.reduce(
      (sum, c) => sum + (c.stats?.interestedPending || 0) + (c.stats?.formSubmitted || 0),
      0
    );
    const activeCount = campaigns.filter((c) => c.status === "SENDING" || c.status === "SCHEDULED").length;
    const convRate = totalReached > 0 ? Math.round((totalConverted / totalReached) * 1000) / 10 : 0;
    return { totalReached, totalConverted, totalInterested, activeCount, convRate };
  }, [campaigns]);

  const handleToggleStatus = async (campaign: CampaignListItem) => {
    if(campaign.status!=="SENDING"){window.location.href="/protected/campaigns/"+campaign.id;return;}
    setBusyId(campaign.id);
    try {
      const endpoint = campaign.status === "SENDING" ? "pause" : "launch";
      const res = await fetch(`/api/campaigns/${campaign.id}/${endpoint}`, { method: "POST" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `Failed to ${endpoint} campaign`);
      toast(
        endpoint === "pause" ? `Paused "${campaign.name}"` : `Launched "${campaign.name}"`,
        "success"
      );
      await loadCampaigns();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Action failed", "error");
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (campaign: CampaignListItem) => {
    if (!window.confirm(`Delete campaign "${campaign.name}" and all its analytics data?`)) return;
    setBusyId(campaign.id);
    try {
      const res = await fetch(`/api/campaigns/${campaign.id}`, { method: "DELETE" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to delete campaign");
      toast(`Deleted "${campaign.name}"`, "success");
      await loadCampaigns();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Delete failed", "error");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="flex-1 min-h-0 overflow-y-auto">
      <Toaster />
      <div className="max-w-7xl mx-auto p-4 md:p-8 space-y-6">
        {/* Header */}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#2D583F] dark:text-[#8EAE95] mb-1">
              <Megaphone className="size-4" />
              <span>Conversion Automation</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-stone-900 dark:text-stone-100">
              Campaigns
            </h1>
            <p className="text-sm text-stone-500 dark:text-stone-400 mt-1">
              Launch personalized template campaigns, automate Flow follow-ups on button taps, and track every conversion stage.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => void loadCampaigns()}
              disabled={loading}
              className="gap-1.5 rounded-xl"
            >
              <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />
              <span>Refresh</span>
            </Button>
            <Button
              asChild
              size="sm"
              className="gap-1.5 rounded-xl bg-[#2D583F] hover:bg-[#234631] text-white"
            >
              <Link href="/protected/campaigns/new">
                <Plus className="size-4" />
                <span>New Campaign</span>
              </Link>
            </Button>
          </div>
        </div>

        {/* Summary KPIs */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          <div className="rounded-2xl border border-stone-200/80 dark:border-stone-800 bg-white dark:bg-[#131915] p-4 shadow-xs">
            <div className="flex items-center justify-between text-xs font-medium text-stone-500 dark:text-stone-400">
              <span>Active / Scheduled</span>
              <Send className="size-4 text-amber-600" />
            </div>
            <p className="text-2xl font-bold mt-1.5">{summary.activeCount}</p>
            <p className="text-[11px] text-stone-500 mt-0.5">{campaigns.length} total campaigns</p>
          </div>

          <div className="rounded-2xl border border-stone-200/80 dark:border-stone-800 bg-white dark:bg-[#131915] p-4 shadow-xs">
            <div className="flex items-center justify-between text-xs font-medium text-stone-500 dark:text-stone-400">
              <span>Audience Reached</span>
              <Users className="size-4 text-sky-600" />
            </div>
            <p className="text-2xl font-bold mt-1.5">{summary.totalReached.toLocaleString()}</p>
            <p className="text-[11px] text-stone-500 mt-0.5">Delivered or sent messages</p>
          </div>

          <div className="rounded-2xl border border-stone-200/80 dark:border-stone-800 bg-white dark:bg-[#131915] p-4 shadow-xs">
            <div className="flex items-center justify-between text-xs font-medium text-stone-500 dark:text-stone-400">
              <span>Total Interested</span>
              <TrendingUp className="size-4 text-[#5F7C65]" />
            </div>
            <p className="text-2xl font-bold mt-1.5">{summary.totalInterested.toLocaleString()}</p>
            <p className="text-[11px] text-stone-500 mt-0.5">Clicked Interested button</p>
          </div>

          <div className="rounded-2xl border border-stone-200/80 dark:border-stone-800 bg-white dark:bg-[#131915] p-4 shadow-xs">
            <div className="flex items-center justify-between text-xs font-medium text-stone-500 dark:text-stone-400">
              <span>Enquiries Converted</span>
              <CheckCircle2 className="size-4 text-emerald-600" />
            </div>
            <p className="text-2xl font-bold mt-1.5">{summary.totalConverted.toLocaleString()}</p>
            <p className="text-[11px] text-emerald-700 dark:text-emerald-400 mt-0.5 font-medium">
              {summary.convRate}% overall conversion
            </p>
          </div>
        </div>

        {/* Filters */}
        <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
          <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-stone-100 dark:bg-stone-900 border border-stone-200/60 dark:border-stone-800">
            {["ALL", "SENDING", "SCHEDULED", "COMPLETED", "PAUSED", "DRAFT"].map((st) => (
              <button
                key={st}
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                  statusFilter === st
                    ? "bg-white dark:bg-stone-800 text-stone-900 dark:text-stone-100 shadow-xs"
                    : "text-stone-500 hover:text-stone-900 dark:hover:text-stone-200"
                }`}
              >
                {st === "ALL" ? "All" : st.charAt(0) + st.slice(1).toLowerCase()}
              </button>
            ))}
          </div>

          <div className="relative sm:w-72">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-3.5 text-stone-400" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search campaign or template..."
              className="pl-8 h-9 text-xs rounded-xl bg-white dark:bg-[#131915]"
            />
          </div>
        </div>

        {/* List */}
        {loading && campaigns.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 rounded-2xl border border-stone-200/80 dark:border-stone-800 bg-white dark:bg-[#131915]">
            <Loader2 className="size-7 animate-spin text-[#5F7C65] mb-3" />
            <p className="text-sm text-stone-500">Loading campaigns…</p>
          </div>
        ) : campaigns.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 px-6 text-center rounded-2xl border border-dashed border-stone-300 dark:border-stone-800 bg-white/70 dark:bg-[#131915]/70">
            <div className="size-14 rounded-2xl bg-[#5F7C65]/10 text-[#2D583F] dark:text-[#8EAE95] flex items-center justify-center mb-4">
              <Megaphone className="size-7" />
            </div>
            <h2 className="text-lg font-semibold">No campaigns yet</h2>
            <p className="text-sm text-stone-500 max-w-md mt-1.5 mb-5">
              Create a campaign to send a personalized template, automatically dispatch a WhatsApp Flow when a lead taps &ldquo;Interested&rdquo;, and track every drop-off and conversion.
            </p>
            <Button asChild className="bg-[#2D583F] hover:bg-[#234631] text-white rounded-xl gap-1.5">
              <Link href="/protected/campaigns/new">
                <Plus className="size-4" />
                Create your first campaign
              </Link>
            </Button>
          </div>
        ) : (
          <div className="grid gap-4">
            {campaigns.map((campaign) => {
              const badge = STATUS_BADGE[campaign.status] || STATUS_BADGE.DRAFT;
              const stats = campaign.stats;
              const total = stats?.total || 0;
              const delivered = stats?.deliveredCumulative || 0;
              const sent = stats?.sentCumulative || 0;
              const interestedTotal = (stats?.interestedPending || 0) + (stats?.formSubmitted || 0);
              const converted = stats?.formSubmitted || 0;

              return (
                <article
                  key={campaign.id}
                  className="rounded-2xl border border-stone-200/80 dark:border-stone-800 bg-white dark:bg-[#131915] p-5 shadow-xs hover:border-[#5F7C65]/50 transition-all"
                >
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex items-center gap-2.5 flex-wrap">
                        <Link
                          href={`/protected/campaigns/${campaign.id}`}
                          className="text-lg font-semibold text-stone-900 dark:text-stone-100 hover:text-[#2D583F] dark:hover:text-[#8EAE95] truncate"
                        >
                          {campaign.name}
                        </Link>
                        <Badge variant="outline" className={`text-[10px] font-semibold ${badge.className}`}>
                          {badge.label}
                        </Badge>
                      </div>
                      <div className="flex items-center gap-3 text-xs text-stone-500 dark:text-stone-400 flex-wrap">
                        <span className="font-mono bg-stone-100 dark:bg-stone-900 px-2 py-0.5 rounded-md">
                          {campaign.templateName}
                        </span>
                        <span>{campaign.rules.length} rule{campaign.rules.length === 1 ? "" : "s"}</span>
                        <span className="flex items-center gap-1">
                          <Clock className="size-3" />
                          {formatDateTime(campaign.startedAt || campaign.scheduledAt || campaign.createdAt)}
                        </span>
                      </div>
                    </div>

                    {/* Actions */}
                    <div className="flex items-center gap-2 shrink-0 flex-wrap">
                      <Button asChild size="sm" className="gap-1.5 rounded-xl bg-[#2D583F] hover:bg-[#234631] text-white h-8 text-xs">
                        <Link href={`/protected/campaigns/${campaign.id}`}>
                          <BarChart3 className="size-3.5" />
                          Analytics
                        </Link>
                      </Button>

                      {(campaign.status === "SENDING" ||
                        campaign.status === "PAUSED" ||
                        (campaign.status === "DRAFT" && (stats?.pending || 0) > 0)) && (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={busyId === campaign.id}
                          onClick={() => void handleToggleStatus(campaign)}
                          className="gap-1.5 rounded-xl h-8 text-xs"
                        >
                          {busyId === campaign.id ? (
                            <Loader2 className="size-3.5 animate-spin" />
                          ) : campaign.status === "SENDING" ? (
                            <Pause className="size-3.5" />
                          ) : (
                            <Play className="size-3.5" />
                          )}
                          {campaign.status === "SENDING" ? "Pause" : "Review"}
                        </Button>
                      )}

                      <Button
                        asChild
                        variant="outline"
                        size="sm"
                        className="gap-1.5 rounded-xl h-8 text-xs"
                      >
                        <a href={`/api/campaigns/${campaign.id}/export`}>
                          <Download className="size-3.5" />
                          CSV
                        </a>
                      </Button>

                      <Button
                        variant="ghost"
                        size="icon"
                        disabled={busyId === campaign.id}
                        onClick={() => void handleDelete(campaign)}
                        className="h-8 w-8 rounded-xl text-stone-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                        title="Delete campaign"
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </div>
                  </div>

                  {/* Mini Conversion Strip */}
                  <div className="mt-4 pt-4 border-t border-stone-100 dark:border-stone-800/70 grid grid-cols-3 sm:grid-cols-6 gap-3 text-xs">
                    <div>
                      <p className="text-stone-500 text-[11px]">Audience</p>
                      <p className="font-semibold text-sm">{total}</p>
                    </div>
                    <div>
                      <p className="text-stone-500 text-[11px]">Sent</p>
                      <p className="font-semibold text-sm">{sent}</p>
                    </div>
                    <div>
                      <p className="text-stone-500 text-[11px]">Delivered</p>
                      <p className="font-semibold text-sm">{delivered}</p>
                    </div>
                    <div>
                      <p className="text-stone-500 text-[11px]">Interested</p>
                      <p className="font-semibold text-sm text-[#2D583F] dark:text-[#8EAE95]">{interestedTotal}</p>
                    </div>
                    <div>
                      <p className="text-stone-500 text-[11px]">No Reply</p>
                      <p className="font-semibold text-sm text-stone-600 dark:text-stone-300">{stats?.noReply || 0}</p>
                    </div>
                    <div>
                      <p className="text-stone-500 text-[11px]">Converted</p>
                      <p className="font-semibold text-sm text-emerald-700 dark:text-emerald-400">
                        {converted}{" "}
                        <span className="text-[11px] font-normal">({stats?.conversionRate || 0}%)</span>
                      </p>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
