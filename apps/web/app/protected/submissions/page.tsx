"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ClipboardList,
  RefreshCw,
  Search,
  Filter,
  Download,
  ExternalLink,
  MessageSquare,
  Workflow,
  Sparkles,
  Calendar,
  Phone,
  User,
  CheckCircle2,
  Copy,
  Check,
  FileText,
  Clock,
  Layers,
  ChevronRight,
  MousePointerClick,
  Info,
  Mail,
  Send,
  AlertTriangle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";

interface FlowSubmissionItem {
  id: string;
  type: "flow";
  itemType?: "flow";
  flowId: string;
  flowName: string;
  metaFlowId: string | null;
  contactId: string | null;
  contactName: string;
  contactPhone: string;
  responseData: Record<string, unknown>;
  submittedAt: string;
  messageId: string;
}

interface TemplateSubmissionItem {
  id: string;
  type: "template";
  itemType?: "template";
  templateName: string;
  buttonText: string;
  contactId: string | null;
  contactName: string;
  contactPhone: string;
  content: string;
  submittedAt: string;
}

type CombinedItem =
  | (FlowSubmissionItem & { itemType: "flow" })
  | (TemplateSubmissionItem & { itemType: "template" });

interface ApiResponse {
  success: boolean;
  emailNotifications?: {
    configured: boolean;
    ownerEmail: string | null;
    submitterEnabled: boolean;
    reason?: string;
  };
  stats: {
    totalFlowSubmissions: number;
    totalTemplateResponses: number;
    todayCount: number;
    uniqueFlowsCount: number;
  };
  flows: Array<{ id: string; name: string; metaFlowId: string | null }>;
  data: {
    all: CombinedItem[];
    flowSubmissions: FlowSubmissionItem[];
    templateSubmissions: TemplateSubmissionItem[];
  };
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

function formatDate(iso: string) {
  try {
    const d = new Date(iso);
    return d.toLocaleString("en-US", {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    });
  } catch {
    return iso;
  }
}

function formatRelativeTime(iso: string) {
  try {
    const diff = Date.now() - new Date(iso).getTime();
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return "Just now";
    if (mins < 60) return `${mins}m ago`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    return `${days}d ago`;
  } catch {
    return "";
  }
}

function formatFieldKey(key: string) {
  return key
    .replace(/[_-]/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export default function SubmissionsDashboardPage() {
  const [data, setData] = useState<ApiResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<"all" | "flows" | "templates">("all");
  const [search, setSearch] = useState("");
  const [selectedFlowId, setSelectedFlowId] = useState<string>("all");
  const [activeDetail, setActiveDetail] = useState<FlowSubmissionItem | null>(null);
  const [copiedJson, setCopiedJson] = useState(false);
  const [sendingTestEmail, setSendingTestEmail] = useState(false);
  const [testEmailFeedback, setTestEmailFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const handleSendTestEmail = async () => {
    setSendingTestEmail(true);
    setTestEmailFeedback(null);
    try {
      const res = await fetch("/api/submissions/test-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const json = await res.json();
      if (!res.ok) {
        setTestEmailFeedback({
          type: "error",
          text: json.error || "Failed to send test email.",
        });
      } else {
        setTestEmailFeedback({
          type: "success",
          text: json.message || "Test email sent successfully!",
        });
      }
    } catch {
      setTestEmailFeedback({
        type: "error",
        text: "Network error while sending test email.",
      });
    } finally {
      setSendingTestEmail(false);
    }
  };

  const fetchSubmissions = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (search) params.set("search", search);
      if (selectedFlowId !== "all") params.set("flowId", selectedFlowId);
      params.set("type", activeTab);

      const res = await fetch(`/api/submissions?${params.toString()}`, {
        cache: "no-store",
      });
      if (res.ok) {
        const json = await res.json();
        setData(json);
      }
    } catch (err) {
      console.error("Failed to load submissions:", err);
    } finally {
      setLoading(false);
    }
  }, [search, selectedFlowId, activeTab]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void fetchSubmissions();
    }, 200);
    return () => clearTimeout(timer);
  }, [fetchSubmissions]);

  // Export submissions to CSV
  const exportToCsv = () => {
    if (!data?.data?.flowSubmissions?.length) return;
    const items = data.data.flowSubmissions;

    const allKeys = Array.from(
      new Set(
        items.flatMap((item) =>
          Object.keys(item.responseData || {}).filter((k) => k !== "flow_token")
        )
      )
    );

    const headers = [
      "Submission ID",
      "Flow Name",
      "Contact Name",
      "Contact Phone",
      "Submitted At",
      ...allKeys.map(formatFieldKey),
    ];

    const rows = items.map((item) => {
      const answers = allKeys.map((k) => {
        const val = (item.responseData || {})[k];
        if (val === undefined || val === null) return "";
        return typeof val === "object" ? JSON.stringify(val) : String(val);
      });

      return [
        item.id,
        `"${item.flowName.replace(/"/g, '""')}"`,
        `"${item.contactName.replace(/"/g, '""')}"`,
        `"${item.contactPhone}"`,
        `"${item.submittedAt}"`,
        ...answers.map((a) => `"${String(a).replace(/"/g, '""')}"`),
      ].join(",");
    });

    const csvContent = "data:text/csv;charset=utf-8," + [headers.join(","), ...rows].join("\n");
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `wachat_submissions_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const copyDetailJson = () => {
    if (!activeDetail) return;
    navigator.clipboard.writeText(JSON.stringify(activeDetail.responseData, null, 2));
    setCopiedJson(true);
    setTimeout(() => setCopiedJson(false), 2000);
  };

  const displayList = useMemo(() => {
    if (!data) return [];
    if (activeTab === "flows") return data.data.flowSubmissions.map((f) => ({ ...f, itemType: "flow" as const }));
    if (activeTab === "templates") return data.data.templateSubmissions.map((t) => ({ ...t, itemType: "template" as const }));
    return data.data.all;
  }, [data, activeTab]);

  return (
    <div className="flex-1 space-y-6 p-4 md:p-8 max-w-7xl mx-auto">
      {/* Top Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-emerald-600 dark:text-emerald-400 mb-1">
            <ClipboardList className="h-4 w-4" />
            <span>Responses & Insights</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground">
            Submissions
          </h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            Real-time responses received from WhatsApp Flows and Interactive Templates.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => void fetchSubmissions()}
            disabled={loading}
            className="gap-1.5"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </Button>

          <Button
            variant="default"
            size="sm"
            onClick={exportToCsv}
            disabled={!data?.data?.flowSubmissions?.length}
            className="gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white"
          >
            <Download className="h-4 w-4" />
            <span>Export CSV</span>
          </Button>
        </div>
      </div>

      {/* Metrics Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
        <div className="p-4 rounded-2xl border border-stone-200/80 dark:border-stone-800 bg-card shadow-xs space-y-1">
          <div className="flex items-center justify-between text-muted-foreground text-xs font-medium">
            <span>Flow Submissions</span>
            <Workflow className="h-4 w-4 text-emerald-500" />
          </div>
          <p className="text-2xl font-bold text-foreground">
            {data?.stats?.totalFlowSubmissions ?? "—"}
          </p>
          <p className="text-[11px] text-muted-foreground">Completed WhatsApp Forms</p>
        </div>

        <div className="p-4 rounded-2xl border border-stone-200/80 dark:border-stone-800 bg-card shadow-xs space-y-1">
          <div className="flex items-center justify-between text-muted-foreground text-xs font-medium">
            <span>Template Replies</span>
            <MousePointerClick className="h-4 w-4 text-sky-500" />
          </div>
          <p className="text-2xl font-bold text-foreground">
            {data?.stats?.totalTemplateResponses ?? "—"}
          </p>
          <p className="text-[11px] text-muted-foreground">Button & Quick Replies</p>
        </div>

        <div className="p-4 rounded-2xl border border-stone-200/80 dark:border-stone-800 bg-card shadow-xs space-y-1">
          <div className="flex items-center justify-between text-muted-foreground text-xs font-medium">
            <span>Today&apos;s Responses</span>
            <Clock className="h-4 w-4 text-amber-500" />
          </div>
          <p className="text-2xl font-bold text-foreground">
            {data?.stats?.todayCount ?? "—"}
          </p>
          <p className="text-[11px] text-muted-foreground">Received in the last 24h</p>
        </div>

        <div className="p-4 rounded-2xl border border-stone-200/80 dark:border-stone-800 bg-card shadow-xs space-y-1">
          <div className="flex items-center justify-between text-muted-foreground text-xs font-medium">
            <span>Active Flows</span>
            <Layers className="h-4 w-4 text-purple-500" />
          </div>
          <p className="text-2xl font-bold text-foreground">
            {data?.stats?.uniqueFlowsCount ?? "—"}
          </p>
          <p className="text-[11px] text-muted-foreground">Ready on WhatsApp</p>
        </div>
      </div>

      {/* Email Notifications Status Bar */}
      {data?.emailNotifications && (
        <div
          className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border p-3.5 text-xs ${
            data.emailNotifications.configured
              ? "border-emerald-500/25 bg-emerald-500/5"
              : "border-amber-500/30 bg-amber-500/5"
          }`}
        >
          <div className="flex items-start sm:items-center gap-2.5">
            {data.emailNotifications.configured ? (
              <Mail className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5 sm:mt-0" />
            ) : (
              <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5 sm:mt-0" />
            )}
            <div className="space-y-0.5">
              <div className="font-semibold text-foreground flex items-center gap-2 flex-wrap">
                <span>Flow Completion Email Alerts</span>
                <Badge
                  variant="outline"
                  className={
                    data.emailNotifications.configured
                      ? "text-[10px] border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                      : "text-[10px] border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                  }
                >
                  {data.emailNotifications.configured ? "Active" : "SMTP Required"}
                </Badge>
              </div>
              <p className="text-muted-foreground">
                {data.emailNotifications.configured
                  ? `Automatically emails ${data.emailNotifications.ownerEmail || "your account email"}${
                      data.emailNotifications.submitterEnabled
                        ? " and sends a confirmation receipt to respondents when they provide an email."
                        : "."
                    }`
                  : "Set SMTP_USER and SMTP_PASS in apps/api/.env and apps/web/.env to receive emails on every Flow completion."}
              </p>
              {testEmailFeedback && (
                <p
                  className={`font-medium pt-0.5 ${
                    testEmailFeedback.type === "success"
                      ? "text-emerald-600 dark:text-emerald-400"
                      : "text-destructive"
                  }`}
                >
                  {testEmailFeedback.text}
                </p>
              )}
            </div>
          </div>

          <Button
            variant="outline"
            size="sm"
            onClick={() => void handleSendTestEmail()}
            disabled={sendingTestEmail || !data.emailNotifications.configured}
            className="h-8 text-xs gap-1.5 shrink-0 self-end sm:self-center"
          >
            {sendingTestEmail ? (
              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Send className="h-3.5 w-3.5" />
            )}
            <span>{sendingTestEmail ? "Sending..." : "Send Test Email"}</span>
          </Button>
        </div>
      )}

      {/* Filter and Tab Bar */}
      <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
        {/* Tab Switcher */}
        <div className="inline-flex items-center p-1 rounded-xl bg-stone-100 dark:bg-stone-900 border border-stone-200/60 dark:border-stone-800">
          <button
            onClick={() => setActiveTab("all")}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
              activeTab === "all"
                ? "bg-white dark:bg-stone-800 text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            All Responses ({data?.pagination?.total ?? 0})
          </button>
          <button
            onClick={() => setActiveTab("flows")}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
              activeTab === "flows"
                ? "bg-white dark:bg-stone-800 text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Flow Submissions ({data?.stats?.totalFlowSubmissions ?? 0})
          </button>
          <button
            onClick={() => setActiveTab("templates")}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
              activeTab === "templates"
                ? "bg-white dark:bg-stone-800 text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Template Replies ({data?.stats?.totalTemplateResponses ?? 0})
          </button>
        </div>

        {/* Search and Flow Select Filters */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 sm:w-64">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by contact, phone, or answer..."
              className="pl-8 text-xs h-9 bg-card"
            />
          </div>

          {/* Flow Dropdown Filter */}
          {data?.flows && data.flows.length > 0 && (
            <select
              value={selectedFlowId}
              onChange={(e) => setSelectedFlowId(e.target.value)}
              aria-label="Filter by WhatsApp Flow"
              className="h-9 px-3 rounded-lg border border-stone-200 dark:border-stone-800 bg-card text-xs text-foreground font-medium focus:outline-hidden"
            >
              <option value="all">All Flows</option>
              {data.flows.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* Main List Container */}
      <div className="space-y-3">
        {loading && !data ? (
          <div className="flex flex-col items-center justify-center p-12 space-y-3 rounded-2xl border border-stone-200/70 dark:border-stone-800 bg-card">
            <RefreshCw className="h-6 w-6 animate-spin text-emerald-500" />
            <p className="text-xs text-muted-foreground font-medium">Loading submissions...</p>
          </div>
        ) : displayList.length === 0 ? (
          <div className="flex flex-col items-center justify-center p-12 text-center rounded-2xl border border-dashed border-stone-200 dark:border-stone-800 bg-card space-y-3">
            <div className="p-3.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
              <ClipboardList className="h-6 w-6" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-foreground">No submissions found</h3>
              <p className="text-xs text-muted-foreground mt-1 max-w-sm">
                When customers complete a WhatsApp Flow or click a template button, their responses will appear right here.
              </p>
            </div>
          </div>
        ) : (
          displayList.map((item) => {
            if (item.itemType === "flow") {
              const flowItem = item as FlowSubmissionItem;
              const entries = Object.entries(flowItem.responseData || {}).filter(
                ([k]) => k !== "flow_token"
              );

              return (
                <div
                  key={flowItem.id}
                  className="group relative rounded-2xl border border-stone-200/80 dark:border-stone-800/80 bg-card p-4 transition-all hover:border-emerald-500/40 hover:shadow-xs"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-3 border-b border-stone-100 dark:border-stone-800/60">
                    <div className="flex items-center gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 font-semibold text-sm">
                        {flowItem.contactName ? flowItem.contactName.slice(0, 2).toUpperCase() : "WA"}
                      </div>
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <h4 className="text-sm font-semibold text-foreground">
                            {flowItem.contactName || "WhatsApp User"}
                          </h4>
                          <Badge variant="outline" className="text-[10px] bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30 font-semibold">
                            Flow: {flowItem.flowName}
                          </Badge>
                        </div>
                        <div className="flex items-center gap-3 text-xs text-muted-foreground mt-0.5">
                          <span className="flex items-center gap-1 font-mono">
                            <Phone className="h-3 w-3 opacity-70" />
                            {flowItem.contactPhone}
                          </span>
                          <span>•</span>
                          <span className="flex items-center gap-1">
                            <Clock className="h-3 w-3 opacity-70" />
                            {formatRelativeTime(flowItem.submittedAt)} ({formatDate(flowItem.submittedAt)})
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Actions */}
                    <div className="flex items-center gap-2 self-end sm:self-auto shrink-0">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setActiveDetail(flowItem)}
                        className="h-8 text-xs gap-1 text-muted-foreground hover:text-foreground"
                      >
                        <Info className="h-3.5 w-3.5" />
                        <span>Inspect Data</span>
                      </Button>

                      <Button
                        asChild
                        variant="outline"
                        size="sm"
                        className="h-8 text-xs gap-1 border-stone-200 dark:border-stone-800 hover:bg-stone-50 dark:hover:bg-stone-900"
                      >
                        <Link href={`/protected?phone=${flowItem.contactPhone.replace(/\D/g, "")}`}>
                          <MessageSquare className="h-3.5 w-3.5 text-emerald-500" />
                          <span>Open Chat</span>
                        </Link>
                      </Button>
                    </div>
                  </div>

                  {/* Form Submission Data Grid Preview */}
                  <div className="pt-3">
                    {entries.length > 0 ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
                        {entries.map(([key, val]) => (
                          <div
                            key={key}
                            className="rounded-xl border border-stone-200/60 dark:border-stone-800/60 bg-stone-50/60 dark:bg-black/20 p-2.5 space-y-0.5"
                          >
                            <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                              {formatFieldKey(key)}
                            </span>
                            <p className="text-xs font-medium text-foreground break-words">
                              {typeof val === "object" && val !== null
                                ? JSON.stringify(val)
                                : String(val ?? "—")}
                            </p>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-muted-foreground italic">
                        Form completed with empty custom fields.
                      </p>
                    )}
                  </div>
                </div>
              );
            }

            // Template Button Reply Item
            const tplItem = item as TemplateSubmissionItem;
            return (
              <div
                key={tplItem.id}
                className="group relative rounded-2xl border border-stone-200/80 dark:border-stone-800/80 bg-card p-4 transition-all hover:border-sky-500/40 hover:shadow-xs"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-500/10 text-sky-600 dark:text-sky-400 border border-sky-500/20 font-semibold text-sm">
                      <MousePointerClick className="h-5 w-5" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <h4 className="text-sm font-semibold text-foreground">
                          {tplItem.contactName || "Contact"}
                        </h4>
                        <Badge variant="outline" className="text-[10px] bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/30 font-semibold">
                          Template Button
                        </Badge>
                      </div>
                      <div className="flex items-center gap-3 text-xs text-muted-foreground mt-0.5">
                        <span className="flex items-center gap-1 font-mono">
                          <Phone className="h-3 w-3 opacity-70" />
                          {tplItem.contactPhone}
                        </span>
                        <span>•</span>
                        <span>{formatDate(tplItem.submittedAt)}</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <div className="px-3 py-1.5 rounded-xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 text-xs font-semibold text-sky-800 dark:text-sky-200">
                      Clicked: &ldquo;{tplItem.buttonText}&rdquo;
                    </div>

                    <Button
                      asChild
                      variant="outline"
                      size="sm"
                      className="h-8 text-xs gap-1 border-stone-200 dark:border-stone-800"
                    >
                      <Link href={`/protected?phone=${tplItem.contactPhone.replace(/\D/g, "")}`}>
                        <MessageSquare className="h-3.5 w-3.5 text-sky-500" />
                        <span>Chat</span>
                      </Link>
                    </Button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Structured Details Dialog */}
      <Dialog open={!!activeDetail} onOpenChange={(open) => !open && setActiveDetail(null)}>
        <DialogContent className="sm:max-w-xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <div className="flex items-center gap-2 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
              <Workflow className="h-4 w-4" />
              <span>WhatsApp Flow Submission Record</span>
            </div>
            <DialogTitle className="text-xl">
              {activeDetail?.flowName || "Submission Details"}
            </DialogTitle>
            <DialogDescription className="text-xs">
              Submitted by {activeDetail?.contactName} ({activeDetail?.contactPhone}) on {activeDetail ? formatDate(activeDetail.submittedAt) : ""}
            </DialogDescription>
          </DialogHeader>

          {activeDetail && (
            <div className="space-y-4 pt-2">
              {/* Form Answers Table */}
              <div className="rounded-xl border border-stone-200 dark:border-stone-800 overflow-hidden">
                <div className="bg-stone-50 dark:bg-stone-900 px-3.5 py-2 text-xs font-semibold text-foreground border-b border-stone-200 dark:border-stone-800">
                  Form Responses
                </div>
                <div className="divide-y divide-stone-100 dark:divide-stone-800/80 p-1">
                  {Object.entries(activeDetail.responseData || {})
                    .filter(([k]) => k !== "flow_token")
                    .map(([k, v]) => (
                      <div key={k} className="flex flex-col sm:flex-row sm:items-center justify-between p-2.5 text-xs gap-1">
                        <span className="font-semibold text-muted-foreground">
                          {formatFieldKey(k)}
                        </span>
                        <span className="font-medium text-foreground break-all text-right">
                          {typeof v === "object" && v !== null ? JSON.stringify(v) : String(v ?? "—")}
                        </span>
                      </div>
                    ))}
                </div>
              </div>

              {/* Raw JSON viewer */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
                    Raw JSON Payload
                  </span>
                  <button
                    onClick={copyDetailJson}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400 hover:underline"
                  >
                    {copiedJson ? (
                      <>
                        <Check className="h-3 w-3" /> Copied!
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" /> Copy JSON
                      </>
                    )}
                  </button>
                </div>
                <pre className="p-3 rounded-xl bg-stone-950 text-emerald-400 font-mono text-xs overflow-x-auto max-h-48">
                  {JSON.stringify(activeDetail.responseData, null, 2)}
                </pre>
              </div>

              {/* Action Buttons */}
              <div className="flex items-center justify-between pt-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setActiveDetail(null)}
                >
                  Close
                </Button>
                <Button
                  asChild
                  size="sm"
                  className="bg-emerald-600 hover:bg-emerald-700 text-white gap-1.5"
                >
                  <Link href={`/protected?phone=${activeDetail.contactPhone.replace(/\D/g, "")}`}>
                    <MessageSquare className="h-4 w-4" />
                    <span>Open in Chat</span>
                  </Link>
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
