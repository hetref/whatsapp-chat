"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  expandAudience,
  workbookAudience,
  simpleWorkbookAudience,
  simpleColumns,
  reviewedAudience,
} from "@/lib/campaigns/audience";
import { normalizeButton } from "@repo/db/campaign";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  Bell,
  Check,
  CheckCircle2,
  Download,
  FileText,
  GitBranch,
  Image as ImageIcon,
  Loader2,
  Mail,
  Megaphone,
  MessageSquare,
  Plus,
  Rocket,
  Save,
  Search,
  Sparkles,
  Upload,
  Users,
  Webhook,
  Workflow,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Toaster, toast } from "@/components/ui/toast";
import { MediaPickerDialog } from "@/components/media-picker-dialog";
import { cleanClientPhone, isValidClientPhone, parseCsvText, type CampaignRuleItem } from "@/lib/campaigns/types";

interface TemplateComponent {
  type: string;
  format?: string;
  text?: string;
  buttons?: Array<{ type: string; text: string; url?: string; phone_number?: string; flow_id?: string }>;
}

interface WhatsAppTemplate {
  id: string;
  name: string;
  status: string;
  category: string;
  language: string;
  components: TemplateComponent[];
  formatted_components?: {
    header: TemplateComponent | null;
    body: TemplateComponent | null;
    footer: TemplateComponent | null;
    buttons: Array<{ type: string; text: string; url?: string; phone_number?: string; flow_id?: string }>;
  };
}

interface PublishedFlow {
  id: string;
  name: string;
  status: string;
  metaFlowId: string | null;
  category: string;
}

interface AudienceRow {
  id: string;
  phoneNumber: string;
  contactName: string;
  customFields: Record<string, string>;
  isValid: boolean;
}

function extractVars(text?: string | null): string[] {
  const regex = /\{\{(\d+)\}\}/g;
  const set = new Set<string>();
  let match: RegExpExecArray | null;
  const str = String(text || "");
  while ((match = regex.exec(str)) !== null) {
    set.add(match[1]);
  }
  return Array.from(set).sort((a, b) => Number(a) - Number(b));
}

function replacePreviewVars(
  text: string,
  sectionMap: Record<string, string>,
  fallbacks: Record<string, string>,
  sampleRow: AudienceRow | null,
): string {
  return text.replace(/\{\{(\d+)\}\}/g, (_, key: string) => {
    const source = sectionMap[key];
    if (source?.startsWith("__static__:")) {
      return source.slice("__static__:".length) || fallbacks[key] || `{{${key}}}`;
    }
    if (sampleRow && source) {
      if (source === "__contact_name__") return sampleRow.contactName || fallbacks[key] || `{{${key}}}`;
      if (source === "__phone_number__") return sampleRow.phoneNumber || fallbacks[key] || `{{${key}}}`;
      const val = sampleRow.customFields[source];
      if (val && val.trim()) return val;
    }
    return fallbacks[key] || `{{${key}}}`;
  });
}

const STEPS = [
  { id: 1, title: "Template", subtitle: "Pick approved message", icon: FileText },
  { id: 2, title: "Audience", subtitle: "Contacts & variable map", icon: Users },
  { id: 3, title: "Rules & Flow", subtitle: "Automate responses", icon: GitBranch },
  { id: 4, title: "Launch", subtitle: "Review & send", icon: Rocket },
];

export default function NewCampaignPage() {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [step, setStep] = useState(1);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");

  // Step 1: Templates
  const [templates, setTemplates] = useState<WhatsAppTemplate[]>([]);
  const [loadingTemplates, setLoadingTemplates] = useState(true);
  const [templateSearch, setTemplateSearch] = useState("");
  const [selectedTemplate, setSelectedTemplate] = useState<WhatsAppTemplate | null>(null);
  const [mediaUrl, setMediaUrl] = useState("");
  const [mediaId, setMediaId] = useState("");
  const [mediaPickerOpen, setMediaPickerOpen] = useState(false);

  // Step 2: Audience & CSV Variable Mapping
  const [csvHeaders, setCsvHeaders] = useState<string[]>([]);
  const [alternate, setAlternate] = useState("");
  const [phoneColumn, setPhoneColumn] = useState("");
  const [nameColumn, setNameColumn] = useState("");
  const [rawCsvRows, setRawCsvRows] = useState<Record<string, string>[]>([]);
  const [manualPhone, setManualPhone] = useState("");
  const [manualName, setManualName] = useState("");
  const [manualStudent, setManualStudent] = useState("");
  const [headerVarMap, setHeaderVarMap] = useState<Record<string, string>>({});
  const [bodyVarMap, setBodyVarMap] = useState<Record<string, string>>({});
  const [bodyFallbacks, setBodyFallbacks] = useState<Record<string, string>>({});
  const [headerFallbacks, setHeaderFallbacks] = useState<Record<string, string>>({});

  // Step 3: Flows, Rules & Integrations
  const [flows, setFlows] = useState<PublishedFlow[]>([]);
  const [rules, setRules] = useState<CampaignRuleItem[]>([]);
  const [followUpDelayHours, setFollowUpDelayHours] = useState(24);
  const [pushAlertsEnabled, setPushAlertsEnabled] = useState(false);
  const [emailAlertsEnabled, setEmailAlertsEnabled] = useState(false);
  const [webhookUrl, setWebhookUrl] = useState("");
  const [webhookSecret, setWebhookSecret] = useState("");

  // Step 4: Dispatch & Submit
  const [batchSize, setBatchSize] = useState(5);
  const [batchDelaySec, setBatchDelaySec] = useState(60);
  const [perMessageDelayMs, setPerMessageDelayMs] = useState(2000);
  const [scheduleEnabled, setScheduleEnabled] = useState(false);
  const [scheduledAt, setScheduledAt] = useState("");
  const requestId = useRef("");
  const [submitting, setSubmitting] = useState(false);

  const loadTemplatesAndFlows = useCallback(async () => {
    setLoadingTemplates(true);
    try {
      const [tplRes, flowRes] = await Promise.all([
        fetch("/api/templates?status=APPROVED", { cache: "no-store" }),
        fetch("/api/flows", { cache: "no-store" }),
      ]);
      const tplJson = await tplRes.json().catch(() => ({}));
      if (!tplRes.ok || !flowRes.ok) {
        toast("Could not load both approved templates and published Flows. Check your account setup.", "error");
      }
      const rawTpls: WhatsAppTemplate[] = Array.isArray(tplJson?.data)
        ? tplJson.data
        : Array.isArray(tplJson?.templates)
          ? tplJson.templates
          : [];
      setTemplates(rawTpls.filter((t) => String(t.status || "").toUpperCase() === "APPROVED"));

      const flowJson = await flowRes.json().catch(() => ({}));
      const rawFlows: PublishedFlow[] = Array.isArray(flowJson?.data) ? flowJson.data : [];
      setFlows(rawFlows.filter((f) => f.status === "PUBLISHED" && Boolean(f.metaFlowId)));
    } catch {
      toast("Failed to load templates or flows", "error");
    } finally {
      setLoadingTemplates(false);
    }
  }, []);

  useEffect(() => {
    void loadTemplatesAndFlows();
  }, [loadTemplatesAndFlows]);

  const templateMeta = useMemo(() => {
    if (!selectedTemplate) {
      return {
        headerComp: null as TemplateComponent | null,
        bodyText: "",
        footerText: "",
        buttons: [] as Array<{ type: string; text: string }>,
        headerVars: [] as string[],
        bodyVars: [] as string[],
        requiresMedia: false,
        mediaFormat: "" as string,
      };
    }
    const comps = Array.isArray(selectedTemplate.components) ? selectedTemplate.components : [];
    const headerComp =
      comps.find((c) => c.type.toUpperCase() === "HEADER") || selectedTemplate.formatted_components?.header || null;
    const bodyComp =
      comps.find((c) => c.type.toUpperCase() === "BODY") || selectedTemplate.formatted_components?.body || null;
    const footerComp =
      comps.find((c) => c.type.toUpperCase() === "FOOTER") || selectedTemplate.formatted_components?.footer || null;
    const buttonsComp = comps.find((c) => c.type.toUpperCase() === "BUTTONS");
    const buttons = buttonsComp?.buttons || selectedTemplate.formatted_components?.buttons || [];
    const format = String(headerComp?.format || "").toUpperCase();
    const requiresMedia = ["IMAGE", "VIDEO", "DOCUMENT"].includes(format);

    return {
      headerComp,
      bodyText: bodyComp?.text || "",
      footerText: footerComp?.text || "",
      buttons,
      headerVars: format === "TEXT" ? extractVars(headerComp?.text) : [],
      bodyVars: extractVars(bodyComp?.text),
      requiresMedia,
      mediaFormat: format,
    };
  }, [selectedTemplate]);

  // Auto-seed branching rules whenever the user picks a template
  const handleSelectTemplate = (tpl: WhatsAppTemplate) => {
    setSelectedTemplate(tpl);
    setProofs({});
    setPermissionRef("");
    setMediaUrl("");
    setMediaId("");
    const useStudent =
      csvHeaders.includes("student_name") &&
      tpl.components?.some((c) => c.type === "BODY" && c.text?.includes("{{1}}"));
    setBodyFallbacks(useStudent ? { "1": "your child" } : {});
    setHeaderFallbacks({});
    setHeaderVarMap({});
    setBodyVarMap(useStudent ? { "1": "student_name" } : {});

    const tplButtons =
      tpl.components?.find((c) => c.type?.toUpperCase() === "BUTTONS")?.buttons ||
      tpl.formatted_components?.buttons ||
      [];
    const negLabels = new Set(["not interested", "not now", "no", "stop", "unsubscribe"]);
    const declineBtn = tplButtons.find((b) => b.type === "QUICK_REPLY" && negLabels.has(normalizeButton(b.text)));

    setRules([
      {
        priority: 0,
        triggerType: "BUTTON_CLICK",
        triggerValue: "Interested",
        outcomeLabel: "INTERESTED",
        actionType: "SEND_FLOW",
        actionConfig: { flowCta: "Fill Enquiry Form", bodyText: "Please complete this short enquiry form." },
        isActive: true,
      },
      {
        priority: 1,
        triggerType: "BUTTON_CLICK",
        triggerValue: declineBtn?.text || "Not Interested",
        outcomeLabel: "NOT_INTERESTED",
        actionType: "NO_ACTION",
        actionConfig: {},
        isActive: true,
      },
    ]);
  };

  const audience = useMemo(
    () => expandAudience(rawCsvRows, phoneColumn, alternate, nameColumn),
    [rawCsvRows, phoneColumn, alternate, nameColumn],
  );
  const [permissionRef, setPermissionRef] = useState("");
  const [proofs, setProofs] = useState<Record<string, string>>({});
  const simple =
    csvHeaders.length === 3 &&
    simpleColumns.every((key, i) => csvHeaders[i] === key) &&
    phoneColumn === "phone_number" &&
    alternate === "alternate_phone";
  const audienceRows = simple ? reviewedAudience(audience.people, proofs) : audience.people;
  const invalidAudienceCount = audience.invalid;
  const sampleRow = audienceRows[0] || null;
  const [blocked, setBlocked] = useState<string[]>([]);
  const [live, setLive] = useState(false);
  const [checked, setChecked] = useState(false);
  useEffect(() => {
    let current = true;
    setChecked(false);
    setLive(false);
    if (audience.people.length)
      fetch("/api/campaigns/preflight", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phones: audience.people.map((r) => r.phoneNumber) }),
      })
        .then(async (res) => {
          if (!res.ok) throw Error();
          return res.json();
        })
        .then((json) => {
          if (current) {
            setLive(json.live === true);
            setBlocked(json.blocked);
            setChecked(true);
          }
        })
        .catch(() => {
          if (current) toast("Could not check opt-outs. Try importing again.", "error");
        });
    return () => {
      current = false;
    };
  }, [audience.people]);
  const eligible = (r: (typeof audienceRows)[number]) =>
    checked && !r.excluded && !blocked.includes(r.phoneNumber) && !!r.evidence && (!r.shared || r.confirmed);
  const validAudience = audienceRows.filter(eligible);
  const handleCsvUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setProofs({});
    setPermissionRef("");
    setRawCsvRows([]);
    setCsvHeaders([]);
    try {
      let rows: Record<string, string>[];
      let headers: string[];
      if (file.name.toLowerCase().endsWith(".xlsx")) {
        const { default: read, readSheetNames } = await import("read-excel-file");
        const sheets = await readSheetNames(file);
        rows =
          sheets.length === 1
            ? simpleWorkbookAudience(await read(file))
            : workbookAudience(
                await read(file, { sheet: "Recipients" }),
                await read(file, { sheet: "Links" }),
                await read(file, { sheet: "Summary" }),
              );
        headers = Object.keys(rows[0]);
      } else {
        ({ rows, headers } = parseCsvText(await file.text()));
      }
      if (!rows.length || new Set(headers).size !== headers.length)
        throw Error("Use one table with unique column names.");
      const alt = headers.find((h) => /alternate|secondary/i.test(h) && !/consent|evidence|id|status/i.test(h)) || "";
      const main =
        headers.find((h) => h !== alt && /phone_number|mobile|whatsapp|main.*91|^phone$/i.test(h)) || headers[0];
      setAlternate(alt);
      setPhoneColumn(main);
      setCsvHeaders(headers);
      setRawCsvRows(rows);
      setNameColumn(headers.find((h) => /parent.*name|contact.*name/i.test(h)) || "");
      setBodyVarMap(
        headers.includes("student_name") && templateMeta?.bodyVars.includes("1") ? { "1": "student_name" } : {},
      );
      setHeaderVarMap({});
      setBodyFallbacks(
        headers.includes("student_name") && templateMeta?.bodyVars.includes("1") ? { "1": "your child" } : {},
      );
      setHeaderFallbacks({});
      toast("Loaded " + rows.length + " records for review", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not read audience", "error");
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
    e.target.value = "";
  };

  const handleAddManualRow = () => {
    if (!isValidClientPhone(manualPhone)) {
      toast("Enter a valid phone number (with country code or 10-digit Indian mobile).", "warning");
      return;
    }
    const newRow: Record<string, string> = {
      phone_number: cleanClientPhone(manualPhone),
      parent_name: manualName.trim(),
      student_name: manualStudent.trim() || manualName.trim(),
    };
    const proof = window.prompt("Enter the opt-in evidence reference for this phone.");
    if (!proof?.trim()) return;
    Object.assign(newRow, {
      consent: "Verified",
      evidence: proof.trim(),
      [phoneColumn || "phone_number"]: newRow.phone_number,
    });
    const nextHeaders = Array.from(new Set([...csvHeaders, "phone_number", "parent_name", "student_name"]));
    setCsvHeaders(nextHeaders);
    if (!phoneColumn) setPhoneColumn("phone_number");
    if (!nameColumn) setNameColumn("parent_name");
    setRawCsvRows((prev) => [...prev, newRow]);
    if (templateMeta.bodyVars.includes("1") && !bodyVarMap["1"]) {
      setBodyVarMap((prev) => ({ ...prev, "1": "student_name" }));
    }
    setManualPhone("");
    setManualName("");
    setManualStudent("");
  };

  const handleDownloadSampleCsv = () => {
    const csv = "student_name,phone_number,alternate_phone\r\n";
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "campaign-audience-sample.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  const updateRuleConfig = (idx: number, configPatch: Record<string, unknown>) => {
    setRules((prev) =>
      prev.map((r, i) => (i === idx ? { ...r, actionConfig: { ...(r.actionConfig || {}), ...configPatch } } : r)),
    );
  };

  const canProceedFromStep = (s: number): boolean => {
    if (s === 1) {
      if (!name.trim()) {
        toast("Enter a campaign name.", "warning");
        return false;
      }
      if (!selectedTemplate) {
        toast("Select an approved WhatsApp template.", "warning");
        return false;
      }
      const negLabels = new Set(["not interested", "not now", "no", "stop", "unsubscribe"]);
      const hasInterested = templateMeta.buttons.some(
        (b) => b.type === "QUICK_REPLY" && normalizeButton(b.text) === "interested",
      );
      const hasDecline = templateMeta.buttons.some(
        (b) => b.type === "QUICK_REPLY" && negLabels.has(normalizeButton(b.text)),
      );
      if (!hasInterested || !hasDecline) {
        toast(
          "Select a template with Interested and a decline quick reply (e.g. Not Interested or Not Now).",
          "warning",
        );
        return false;
      }
      if (templateMeta.requiresMedia && !mediaUrl.trim() && !mediaId.trim()) {
        toast(`This template requires a ${templateMeta.mediaFormat.toLowerCase()} header.`, "warning");
        return false;
      }
      return true;
    }
    if (s === 2) {
      if (invalidAudienceCount || !checked || !audienceRows.length || alternate === phoneColumn) {
        toast("Choose distinct columns and resolve invalid phone rows.", "warning");
        return false;
      }
      const unmapped = templateMeta.bodyVars.filter((v) => !bodyVarMap[v] && !bodyFallbacks[v]);
      if (unmapped.length > 0) {
        toast(`Map variable(s) {{${unmapped.join("}}, {{")}}} or set a fallback value.`, "warning");
        return false;
      }
      const needsFallback = templateMeta.bodyVars.filter((v) => {
        const source = bodyVarMap[v];
        if (!source || source.startsWith("__static__:") || bodyFallbacks[v]?.trim()) return false;
        return validAudience.some((r) => {
          const val =
            source === "__contact_name__"
              ? r.contactName
              : source === "__phone_number__"
                ? r.phoneNumber
                : r.customFields[source];
          return !String(val || "").trim();
        });
      });
      if (needsFallback.length > 0) {
        toast(
          `Add a neutral fallback (e.g. "your child") for {{${needsFallback.join("}}, {{")}}} to cover shared or blank rows.`,
          "warning",
        );
        return false;
      }
      return true;
    }
    if (s === 3) {
      if (!rules[0]?.actionConfig.flowId) {
        toast("Choose a published Flow.", "warning");
        return false;
      }
      if (webhookUrl.trim() && !/^https?:\/\//i.test(webhookUrl.trim())) {
        toast("Webhook URL must start with http:// or https://", "warning");
        return false;
      }
      return true;
    }
    return true;
  };

  const handleSubmit = async (mode: "draft" | "launch") => {
    if (!selectedTemplate) return;
    if (![1, 2, 3].every(canProceedFromStep)) return;
    if (mode === "launch" && !live) return;
    if (mode === "launch" && validAudience.length === 0) {
      toast("Add at least one valid recipient before launching.", "error");
      return;
    }
    if (scheduleEnabled && mode === "launch" && !scheduledAt) {
      toast("Pick a schedule date/time or switch to Send Now.", "warning");
      return;
    }

    if (
      mode === "launch" &&
      !window.confirm(
        "Confirm live " +
          (scheduleEnabled ? "schedule" : "launch") +
          " for the first wave of up to 25 eligible phones?",
      )
    )
      return;
    setSubmitting(true);
    try {
      requestId.current ||= crypto.randomUUID();
      const payload = {
        requestId: requestId.current,
        name: name.trim(),
        description: description.trim() || null,
        templateName: selectedTemplate.name,
        templateLanguage: selectedTemplate.language || "en_US",
        templateCategory: selectedTemplate.category || null,
        templateSnapshot: selectedTemplate,
        mediaUrl: mediaUrl.trim() || null,
        mediaId: mediaId.trim() || null,
        variableMapping: {
          header: headerVarMap,
          body: bodyVarMap,
          fallbacks: {
            header: headerFallbacks,
            body: bodyFallbacks,
          },
        },
        batchSize,
        batchDelaySec,
        perMessageDelayMs,
        followUpDelayHours,
        pushAlertsEnabled,
        emailAlertsEnabled,
        webhookUrl: webhookUrl.trim() || null,
        webhookSecret: webhookSecret.trim() || null,
        scheduledAt: mode === "launch" && scheduleEnabled && scheduledAt ? new Date(scheduledAt).toISOString() : null,
        launchNow: mode === "launch" && !scheduleEnabled,
        rules: rules.map((r, i) => ({ ...r, priority: i })),
        confirmWave: mode === "launch" ? 1 : undefined,
        interestOnly: true,
        recipients: audienceRows.map((r) => ({
          links: r.links,
          evidence: r.evidence,
          confirmed: r.confirmed,
          excluded: r.excluded,
          phoneNumber: r.phoneNumber,
          contactName: r.contactName || null,
          customFields: r.customFields,
        })),
      };

      const res = await fetch("/api/campaigns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to create campaign");

      const campaignId = json.data?.id;
      toast(
        json.existing
          ? "Opening the existing campaign. Check its current status before continuing."
          : mode === "draft"
            ? "Campaign saved as draft"
            : scheduleEnabled
              ? "Campaign scheduled!"
              : "Campaign launched! Sending in background.",
        "success",
      );
      router.push(campaignId ? `/protected/campaigns/${campaignId}` : "/protected/campaigns");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to save campaign", "error");
    } finally {
      setSubmitting(false);
    }
  };

  const filteredTemplates = useMemo(() => {
    const q = templateSearch.trim().toLowerCase();
    if (!q) return templates;
    return templates.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.category.toLowerCase().includes(q) ||
        (t.formatted_components?.body?.text || "").toLowerCase().includes(q),
    );
  }, [templates, templateSearch]);

  const previewBody = selectedTemplate
    ? replacePreviewVars(templateMeta.bodyText, bodyVarMap, bodyFallbacks, sampleRow)
    : "";

  return (
    <div className="flex-1 min-h-0 overflow-y-auto">
      <Toaster />
      <div className="max-w-6xl mx-auto p-4 md:p-8 space-y-6">
        {/* Header */}
        <div className="flex items-center justify-between gap-3">
          <div>
            <Button asChild variant="ghost" size="sm" className="-ml-2 mb-1 gap-1.5 text-stone-500">
              <Link href="/protected/campaigns">
                <ArrowLeft className="size-4" />
                Back to Campaigns
              </Link>
            </Button>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight flex items-center gap-2.5">
              <Megaphone className="size-6 text-[#2D583F] dark:text-[#8EAE95]" />
              New Campaign
            </h1>
          </div>
        </div>

        {/* Stepper */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          {STEPS.map((s) => {
            const Icon = s.icon;
            const active = step === s.id;
            const done = step > s.id;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => {
                  if (s.id < step || (s.id === step + 1 && canProceedFromStep(step))) setStep(s.id);
                }}
                className={`flex items-center gap-3 p-3 rounded-2xl border text-left transition-all ${
                  active
                    ? "border-[#2D583F] bg-[#5F7C65]/10 text-[#2D583F] dark:text-[#8EAE95]"
                    : done
                      ? "border-emerald-500/30 bg-emerald-50/40 dark:bg-emerald-950/20 text-stone-800 dark:text-stone-200"
                      : "border-stone-200 dark:border-stone-800 bg-white dark:bg-[#131915] text-stone-500"
                }`}
              >
                <div
                  className={`size-8 rounded-xl flex items-center justify-center shrink-0 ${
                    active
                      ? "bg-[#2D583F] text-white"
                      : done
                        ? "bg-emerald-600 text-white"
                        : "bg-stone-100 dark:bg-stone-800 text-stone-500"
                  }`}
                >
                  {done ? <Check className="size-4" /> : <Icon className="size-4" />}
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-semibold truncate">{s.title}</p>
                  <p className="text-[11px] opacity-75 truncate">{s.subtitle}</p>
                </div>
              </button>
            );
          })}
        </div>

        {/* Step Content */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-5">
            {/* STEP 1 */}
            {step === 1 && (
              <div className="rounded-2xl border border-stone-200/80 dark:border-stone-800 bg-white dark:bg-[#131915] p-5 space-y-5">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label htmlFor="campaign-name">Campaign Name *</Label>
                    <Input
                      id="campaign-name"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="e.g., Brilliant Minds ICSE Admissions – Batch 1"
                      className="rounded-xl"
                    />
                  </div>
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label htmlFor="campaign-desc">Description (optional)</Label>
                    <Textarea
                      id="campaign-desc"
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder="Internal notes about this audience or offer..."
                      rows={2}
                      className="rounded-xl"
                    />
                  </div>
                </div>

                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <Label>Select Approved WhatsApp Template *</Label>
                    <Link
                      href="/protected/templates/new"
                      className="text-xs text-[#2D583F] dark:text-[#8EAE95] hover:underline font-medium"
                    >
                      + Create template
                    </Link>
                  </div>
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-3.5 text-stone-400" />
                    <Input
                      value={templateSearch}
                      onChange={(e) => setTemplateSearch(e.target.value)}
                      placeholder="Search approved templates..."
                      className="pl-8 h-9 text-xs rounded-xl"
                    />
                  </div>

                  {loadingTemplates ? (
                    <div className="flex items-center justify-center py-10 text-sm text-stone-500">
                      <Loader2 className="size-5 animate-spin mr-2" />
                      Loading templates…
                    </div>
                  ) : filteredTemplates.length === 0 ? (
                    <p className="text-sm text-stone-500 py-8 text-center">
                      No approved templates found. Approve one in Templates first.
                    </p>
                  ) : (
                    <div className="grid sm:grid-cols-2 gap-3 max-h-96 overflow-y-auto pr-1">
                      {filteredTemplates.map((tpl) => {
                        const selected = selectedTemplate?.id === tpl.id;
                        const btnCount =
                          tpl.components?.find((c) => c.type === "BUTTONS")?.buttons?.length ||
                          tpl.formatted_components?.buttons?.length ||
                          0;
                        const body =
                          tpl.components?.find((c) => c.type === "BODY")?.text ||
                          tpl.formatted_components?.body?.text ||
                          "";
                        return (
                          <button
                            key={tpl.id}
                            type="button"
                            onClick={() => handleSelectTemplate(tpl)}
                            className={`text-left p-3.5 rounded-xl border transition-all ${
                              selected
                                ? "border-[#2D583F] bg-[#5F7C65]/10 ring-1 ring-[#2D583F]/30"
                                : "border-stone-200 dark:border-stone-800 hover:border-[#5F7C65]/50"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 mb-1">
                              <span className="font-semibold text-xs truncate">{tpl.name}</span>
                              {selected && <CheckCircle2 className="size-4 text-[#2D583F] shrink-0" />}
                            </div>
                            <p className="text-[11px] text-stone-500 line-clamp-3 whitespace-pre-wrap">{body}</p>
                            <div className="flex items-center gap-1.5 mt-2">
                              <Badge variant="outline" className="text-[10px]">
                                {tpl.category}
                              </Badge>
                              {btnCount > 0 && (
                                <Badge
                                  variant="outline"
                                  className="text-[10px] bg-amber-50 text-amber-800 border-amber-200"
                                >
                                  {btnCount} button{btnCount === 1 ? "" : "s"}
                                </Badge>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {templateMeta.requiresMedia && (
                  <div className="p-4 rounded-xl border border-amber-200 bg-amber-50/50 dark:bg-amber-950/20 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <Label className="text-xs font-semibold flex items-center gap-1.5">
                        <ImageIcon className="size-4" />
                        Header {templateMeta.mediaFormat} Required
                      </Label>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setMediaPickerOpen(true)}
                        className="h-7 text-xs rounded-lg"
                      >
                        Pick from Library
                      </Button>
                    </div>
                    <Input
                      value={mediaUrl}
                      onChange={(e) => setMediaUrl(e.target.value)}
                      placeholder="HTTPS media URL..."
                      className="rounded-xl text-xs bg-white dark:bg-[#131915]"
                    />
                  </div>
                )}
              </div>
            )}

            {/* STEP 2 */}
            {step === 2 && (
              <div className="rounded-2xl border border-stone-200/80 dark:border-stone-800 bg-white dark:bg-[#131915] p-5 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="font-semibold text-base">Import students and phones</h2>
                    <p className="text-xs text-stone-500">
                      Upload one sheet with student_name, phone_number and alternate_phone. Leave missing alternates
                      blank. Importing previews the numbers and checks opt-outs. Nothing is saved or sent.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={handleDownloadSampleCsv}
                      className="gap-1.5 rounded-xl text-xs"
                    >
                      <Download className="size-3.5" />
                      Sample CSV
                    </Button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".csv,.xlsx"
                      onChange={handleCsvUpload}
                      className="hidden"
                    />
                    <Button
                      size="sm"
                      onClick={() => fileInputRef.current?.click()}
                      className="gap-1.5 rounded-xl bg-[#2D583F] hover:bg-[#234631] text-white text-xs"
                    >
                      <Upload className="size-3.5" />
                      Upload CSV or XLSX
                    </Button>
                  </div>
                </div>

                {/* Quick manual add */}
                <div className="p-3.5 rounded-xl bg-stone-50 dark:bg-stone-900/60 border border-stone-200/70 dark:border-stone-800 grid sm:grid-cols-4 gap-2">
                  <Input
                    value={manualPhone}
                    onChange={(e) => setManualPhone(e.target.value)}
                    placeholder="Phone (e.g. 9198765...)"
                    className="h-8 text-xs rounded-lg bg-white dark:bg-[#131915]"
                  />
                  <Input
                    value={manualName}
                    onChange={(e) => setManualName(e.target.value)}
                    placeholder="Parent Name"
                    className="h-8 text-xs rounded-lg bg-white dark:bg-[#131915]"
                  />
                  <Input
                    value={manualStudent}
                    onChange={(e) => setManualStudent(e.target.value)}
                    placeholder="Student Name ({{1}})"
                    className="h-8 text-xs rounded-lg bg-white dark:bg-[#131915]"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleAddManualRow}
                    className="h-8 text-xs rounded-lg gap-1"
                  >
                    <Plus className="size-3.5" /> Add Contact
                  </Button>
                </div>

                {csvHeaders.length > 0 && (
                  <div className="grid sm:grid-cols-2 gap-3 pt-2 border-t border-stone-100 dark:border-stone-800">
                    <div className="space-y-1">
                      <Label className="text-xs">Phone Number Column *</Label>
                      <select
                        value={phoneColumn}
                        onChange={(e) => {
                          setPhoneColumn(e.target.value);
                          if (e.target.value === alternate) setAlternate("");
                        }}
                        className="w-full h-9 rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#131915] px-3 text-xs"
                      >
                        {csvHeaders.map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">Alternate number</Label>
                      <select
                        value={alternate}
                        onChange={(e) => setAlternate(e.target.value)}
                        className="w-full h-9 border rounded-xl px-3 text-xs"
                      >
                        <option value="">None</option>
                        {csvHeaders
                          .filter((h) => h !== phoneColumn)
                          .map((h) => (
                            <option key={h}>{h}</option>
                          ))}
                      </select>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">Display Name Column</Label>
                      <select
                        value={nameColumn}
                        onChange={(e) => setNameColumn(e.target.value)}
                        className="w-full h-9 rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#131915] px-3 text-xs"
                      >
                        <option value="">Auto-detect</option>
                        {csvHeaders.map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}

                {/* Per-recipient variable mapping */}
                {(templateMeta.bodyVars.length > 0 || templateMeta.headerVars.length > 0) && (
                  <div className="space-y-3 pt-3 border-t border-stone-100 dark:border-stone-800">
                    <div className="flex items-center gap-2 text-xs font-semibold text-[#2D583F] dark:text-[#8EAE95]">
                      <Sparkles className="size-4" />
                      Variable Mapping (personalized per recipient!)
                    </div>
                    {templateMeta.headerVars.map((v) => (
                      <div key={`h_${v}`} className="grid sm:grid-cols-3 gap-2 items-center">
                        <span className="text-xs font-mono font-semibold">Header {`{{${v}}}`}</span>
                        <select
                          value={headerVarMap[v] || ""}
                          onChange={(e) => setHeaderVarMap((p) => ({ ...p, [v]: e.target.value }))}
                          className="h-9 rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#131915] px-3 text-xs"
                        >
                          <option value="">Choose CSV column…</option>
                          {csvHeaders.map((h) => (
                            <option key={h} value={h}>
                              {h}
                            </option>
                          ))}
                        </select>
                        <Input
                          value={headerFallbacks[v] || ""}
                          onChange={(e) => setHeaderFallbacks((p) => ({ ...p, [v]: e.target.value }))}
                          placeholder="Fallback if blank"
                          className="h-9 text-xs rounded-xl"
                        />
                      </div>
                    ))}
                    {templateMeta.bodyVars.map((v) => (
                      <div key={`b_${v}`} className="grid sm:grid-cols-3 gap-2 items-center">
                        <span className="text-xs font-mono font-semibold">Body {`{{${v}}}`}</span>
                        <select
                          value={bodyVarMap[v] || ""}
                          onChange={(e) => setBodyVarMap((p) => ({ ...p, [v]: e.target.value }))}
                          className="h-9 rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#131915] px-3 text-xs"
                        >
                          <option value="">Choose CSV column…</option>
                          {csvHeaders.map((h) => (
                            <option key={h} value={h}>
                              {h}
                            </option>
                          ))}
                        </select>
                        <Input
                          value={bodyFallbacks[v] || ""}
                          onChange={(e) => setBodyFallbacks((p) => ({ ...p, [v]: e.target.value }))}
                          placeholder='Fallback (e.g. "your child")'
                          className="h-9 text-xs rounded-xl"
                        />
                      </div>
                    ))}
                  </div>
                )}

                {/* Audience preview table */}
                {rawCsvRows.length > 0 && (
                  <div className="space-y-2 pt-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold">
                        {audienceRows.length} unique phones · {audience.repeats} repeats · {audience.shared} shared ·{" "}
                        {checked ? blocked.length + " suppressed" : "Checking opt-outs"} ·
                        <span className="text-emerald-700 dark:text-emerald-400">
                          {validAudience.length} eligible · {audienceRows.length - validAudience.length} held
                        </span>
                        {invalidAudienceCount > 0 && (
                          <span className="text-red-600 ml-2">
                            {invalidAudienceCount} invalid. Correct the source before continuing.
                          </span>
                        )}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setAlternate("");
                          setPhoneColumn("");
                          setRawCsvRows([]);
                          setCsvHeaders([]);
                        }}
                        className="text-stone-400 hover:text-red-600"
                      >
                        Clear all
                      </button>
                    </div>
                    {simple ? (
                      <div className="space-y-2 rounded-xl border p-3 text-xs">
                        <p>
                          Enter a dated permission record reference, then check the numbers it covers. Verify all
                          student links for shared phones. Unchecked numbers stay on hold.
                        </p>
                        <Input
                          value={permissionRef}
                          maxLength={300}
                          onChange={(e) => setPermissionRef(e.target.value)}
                          placeholder="Opt-in record reference"
                          aria-label="Opt-in record reference"
                        />
                        <div className="flex gap-2 flex-wrap">
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={!checked || !permissionRef.trim()}
                            onClick={() => {
                              const targets = audienceRows.filter(
                                (r) => !r.shared && !r.excluded && !blocked.includes(r.phoneNumber) && !r.evidence,
                              );
                              if (
                                targets.length &&
                                window.confirm(
                                  "Does this record document marketing opt-in for all " +
                                    targets.length +
                                    " remaining non-shared numbers, including alternates?",
                                )
                              ) {
                                setProofs((prev) => ({
                                  ...prev,
                                  ...Object.fromEntries(targets.map((r) => [r.phoneNumber, permissionRef.trim()])),
                                }));
                              }
                            }}
                          >
                            Confirm all non-shared phones
                          </Button>
                          <Button size="sm" variant="outline" onClick={() => setProofs({})}>
                            Clear confirmations
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <p className="text-xs text-stone-500">
                        Only verified numbers with evidence and reviewed shared links are eligible.
                      </p>
                    )}
                    {audience.invalidRows.map((row) => (
                      <p key={row.id} className="text-xs text-red-600">
                        {row.links[0].source} needs a valid number
                      </p>
                    ))}
                    <div className="max-h-56 overflow-y-auto rounded-xl border border-stone-200 dark:border-stone-800">
                      <table className="w-full text-xs">
                        <thead className="bg-stone-50 dark:bg-stone-900 sticky top-0 text-left">
                          <tr>
                            <th className="p-2.5 font-semibold">Phone</th>
                            <th className="p-2.5 font-semibold">Name</th>
                            {templateMeta.bodyVars.map((v) => (
                              <th key={v} className="p-2.5 font-semibold font-mono">{`{{${v}}}`}</th>
                            ))}
                            <th className="p-2.5 font-semibold">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-stone-100 dark:divide-stone-800">
                          {audienceRows.map((r) => (
                            <tr key={r.id}>
                              <td className="p-2.5 font-mono">{r.phoneNumber}</td>
                              <td className="p-2.5">
                                {r.links.map((l) => l.studentId + " (" + l.role + ")").join(", ")} {r.contactName}
                              </td>
                              {templateMeta.bodyVars.map((v) => (
                                <td key={v} className="p-2.5 font-medium text-[#2D583F] dark:text-[#8EAE95]">
                                  {replacePreviewVars(`{{${v}}}`, bodyVarMap, bodyFallbacks, r)}
                                </td>
                              ))}
                              <td className="p-2.5">
                                {simple && checked && !blocked.includes(r.phoneNumber) && !r.excluded && (
                                  <label className="block">
                                    <input
                                      type="checkbox"
                                      checked={!!proofs[r.phoneNumber]}
                                      disabled={!permissionRef.trim() && !proofs[r.phoneNumber]}
                                      onChange={(e) =>
                                        setProofs({
                                          ...proofs,
                                          [r.phoneNumber]: e.target.checked ? permissionRef.trim() : "",
                                        })
                                      }
                                    />
                                    {r.shared ? " Confirm all shared links" : " Confirm opt-in"} {proofs[r.phoneNumber]}
                                  </label>
                                )}
                                {eligible(r) ? (
                                  <span className="text-emerald-600 font-medium">Eligible</span>
                                ) : (
                                  <span className="text-red-600 font-medium">
                                    {blocked.includes(r.phoneNumber) ? "Opted out" : "Held"}
                                  </span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* STEP 3 */}
            {step === 3 && (
              <div className="space-y-5">
                <div className="rounded-2xl border border-stone-200/80 dark:border-stone-800 bg-white dark:bg-[#131915] p-5 space-y-4">
                  <h2 className="font-semibold text-base">Interested replies</h2>
                  <p className="text-sm">
                    An Interested tap on the campaign message queues one Flow. {rules[1]?.triggerValue || "Not Now"},
                    other buttons and text replies are recorded without a follow-up.
                  </p>
                  {rules.slice(0, 1).map((rule, idx) => (
                    <div key={idx}>
                      <div className="grid sm:grid-cols-2 gap-2.5 pt-1">
                        <div className="space-y-1 sm:col-span-2">
                          <Label className="text-[11px] flex items-center gap-1">
                            <Workflow className="size-3.5 text-[#5F7C65]" /> Select Published Flow
                          </Label>
                          <select
                            value={String(rule.actionConfig?.flowId || "")}
                            onChange={(e) => {
                              const f = flows.find((fl) => fl.id === e.target.value);
                              updateRuleConfig(idx, {
                                flowId: f?.id || "",
                                metaFlowId: f?.metaFlowId || null,
                                flowName: f?.name || null,
                              });
                            }}
                            className="w-full h-9 rounded-lg border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#131915] px-2.5 text-xs"
                          >
                            <option value="">Choose a published Flow…</option>
                            {flows.map((f) => (
                              <option key={f.id} value={f.id}>
                                {f.name} ({f.category})
                              </option>
                            ))}
                          </select>
                          {flows.length === 0 && (
                            <p className="text-[11px] text-amber-600">
                              No published Flows found. Create & publish one in{" "}
                              <Link href="/protected/flows/new" className="underline">
                                Flows Builder
                              </Link>
                              .
                            </p>
                          )}
                        </div>
                        <div className="space-y-1">
                          <Label className="text-[11px]">Flow Button CTA (max 20 chars)</Label>
                          <Input
                            value={String(rule.actionConfig?.flowCta || "")}
                            onChange={(e) => updateRuleConfig(idx, { flowCta: e.target.value.slice(0, 20) })}
                            placeholder="Fill Enquiry Form"
                            className="h-9 text-xs rounded-lg bg-white dark:bg-[#131915]"
                          />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-[11px]">Flow Header (optional)</Label>
                          <Input
                            value={String(rule.actionConfig?.headerText || "")}
                            onChange={(e) => updateRuleConfig(idx, { headerText: e.target.value })}
                            placeholder="Quick Enquiry"
                            className="h-9 text-xs rounded-lg bg-white dark:bg-[#131915]"
                          />
                        </div>
                        <div className="space-y-1 sm:col-span-2">
                          <Label className="text-[11px]">
                            Flow Body Text (supports {`{{1}}`} & CSV columns like {`{{student_name}}`})
                          </Label>
                          <Textarea
                            value={String(rule.actionConfig?.bodyText || "")}
                            onChange={(e) => updateRuleConfig(idx, { bodyText: e.target.value })}
                            rows={2}
                            placeholder="Great! Please fill in a few quick details for {{1}} so we can share the best batch."
                            className="text-xs rounded-lg bg-white dark:bg-[#131915]"
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Alerts & Optional n8n Webhook */}
                <div className="rounded-2xl border border-stone-200/80 dark:border-stone-800 bg-white dark:bg-[#131915] p-5 space-y-4">
                  <h3 className="font-semibold text-sm flex items-center gap-2">
                    <Webhook className="size-4 text-[#5F7C65]" />
                    Alerts & Optional Integrations (n8n / Sheets / CRM)
                  </h3>
                  <div className="grid sm:grid-cols-2 gap-3 text-xs">
                    <label className="flex items-center gap-2.5 p-3 rounded-xl border border-stone-200 dark:border-stone-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={pushAlertsEnabled}
                        onChange={(e) => setPushAlertsEnabled(e.target.checked)}
                      />
                      <Bell className="size-4 text-[#5F7C65]" />
                      <div>
                        <p className="font-medium">Mobile Push Alerts</p>
                        <p className="text-[11px] text-stone-500">Notify on form submission</p>
                      </div>
                    </label>
                    <label className="flex items-center gap-2.5 p-3 rounded-xl border border-stone-200 dark:border-stone-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={emailAlertsEnabled}
                        onChange={(e) => setEmailAlertsEnabled(e.target.checked)}
                      />
                      <Mail className="size-4 text-[#5F7C65]" />
                      <div>
                        <p className="font-medium">Email Notifications</p>
                        <p className="text-[11px] text-stone-500">Email every submitted enquiry</p>
                      </div>
                    </label>
                  </div>
                  <div className="grid sm:grid-cols-3 gap-3">
                    <div className="space-y-1 sm:col-span-2">
                      <Label className="text-xs">Outgoing Webhook URL (optional, for n8n / Zapier)</Label>
                      <Input
                        value={webhookUrl}
                        onChange={(e) => setWebhookUrl(e.target.value)}
                        placeholder="https://your-n8n.com/webhook/campaign-leads"
                        className="text-xs rounded-xl"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">Drop-off Window (hrs)</Label>
                      <Input
                        type="number"
                        min={1}
                        max={168}
                        value={followUpDelayHours}
                        onChange={(e) => setFollowUpDelayHours(Number(e.target.value) || 24)}
                        className="text-xs rounded-xl"
                      />
                    </div>
                  </div>
                  {webhookUrl.trim() && (
                    <div className="space-y-1">
                      <Label className="text-xs">Webhook Signing Secret (optional HMAC-SHA256)</Label>
                      <Input
                        value={webhookSecret}
                        onChange={(e) => setWebhookSecret(e.target.value)}
                        placeholder="Used to sign X-WaChat-Signature header"
                        className="text-xs rounded-xl"
                      />
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* STEP 4 */}
            {step === 4 && (
              <div className="rounded-2xl border border-stone-200/80 dark:border-stone-800 bg-white dark:bg-[#131915] p-5 space-y-5">
                <h2 className="font-semibold text-base">Review & Launch</h2>
                <p className="text-sm">
                  {audienceRows.length - validAudience.length} phones excluded.{" "}
                  {live ? "Only the first wave will be released." : "Draft mode. No messages can be sent."}
                </p>

                <div className="grid sm:grid-cols-3 gap-3 text-xs">
                  <div className="p-3.5 rounded-xl bg-stone-50 dark:bg-stone-900 border border-stone-200/70 dark:border-stone-800">
                    <p className="text-stone-500">Template</p>
                    <p className="font-semibold font-mono mt-0.5 truncate">{selectedTemplate?.name}</p>
                  </div>
                  <div className="p-3.5 rounded-xl bg-stone-50 dark:bg-stone-900 border border-stone-200/70 dark:border-stone-800">
                    <p className="text-stone-500">Eligible phones</p>
                    <p className="font-semibold text-lg text-[#2D583F] dark:text-[#8EAE95]">{validAudience.length}</p>
                  </div>
                  <div className="p-3.5 rounded-xl bg-stone-50 dark:bg-stone-900 border border-stone-200/70 dark:border-stone-800">
                    <p className="text-stone-500">Automation Rules</p>
                    <p className="font-semibold text-lg">{rules.length}</p>
                  </div>
                </div>

                <div className="grid sm:grid-cols-3 gap-3">
                  <div className="space-y-1">
                    <Label className="text-xs">Batch Size</Label>
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={batchSize}
                      onChange={(e) => setBatchSize(Number(e.target.value) || 10)}
                      className="rounded-xl text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Delay Between Batches (sec)</Label>
                    <Input
                      type="number"
                      min={0}
                      max={300}
                      value={batchDelaySec}
                      onChange={(e) => setBatchDelaySec(Number(e.target.value) || 3)}
                      className="rounded-xl text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Per-Message Delay (ms)</Label>
                    <Input
                      type="number"
                      min={100}
                      max={10000}
                      value={perMessageDelayMs}
                      onChange={(e) => setPerMessageDelayMs(Number(e.target.value) || 350)}
                      className="rounded-xl text-xs"
                    />
                  </div>
                </div>

                <div className="p-4 rounded-xl border border-stone-200 dark:border-stone-800 space-y-3">
                  <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                    <input
                      type="checkbox"
                      checked={scheduleEnabled}
                      onChange={(e) => setScheduleEnabled(e.target.checked)}
                    />
                    Schedule for later instead of sending immediately
                  </label>
                  {scheduleEnabled && (
                    <Input
                      type="datetime-local"
                      value={scheduledAt}
                      onChange={(e) => setScheduledAt(e.target.value)}
                      className="rounded-xl text-xs sm:max-w-xs"
                    />
                  )}
                  <p className="text-[11px] text-stone-500">
                    Each wave needs approval. The first wave contains up to 25 phones, the second up to 50, then up to
                    100. A batch is a smaller group within a wave. Missing quality or capacity data pauses sending.
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={submitting || !validAudience.length}
                    onClick={() => void handleSubmit("draft")}
                    className="gap-1.5 rounded-xl"
                  >
                    <Save className="size-4" />
                    Save as Draft
                  </Button>
                  <Button
                    type="button"
                    disabled={submitting || !live || !validAudience.length}
                    onClick={() => void handleSubmit("launch")}
                    className="gap-1.5 rounded-xl bg-[#2D583F] hover:bg-[#234631] text-white"
                  >
                    {submitting ? <Loader2 className="size-4 animate-spin" /> : <Rocket className="size-4" />}
                    {!live
                      ? "Live sending disabled"
                      : scheduleEnabled
                        ? "Schedule Campaign"
                        : `Launch wave 1 (${Math.min(25, validAudience.length)})`}
                  </Button>
                </div>
              </div>
            )}

            {/* Step Navigation Footer */}
            <div className="flex items-center justify-between">
              <Button
                type="button"
                variant="outline"
                disabled={step === 1}
                onClick={() => setStep((s) => Math.max(1, s - 1))}
                className="gap-1.5 rounded-xl"
              >
                <ArrowLeft className="size-4" />
                Previous
              </Button>
              {step < 4 && (
                <Button
                  type="button"
                  onClick={() => {
                    if (canProceedFromStep(step)) setStep((s) => Math.min(4, s + 1));
                  }}
                  className="gap-1.5 rounded-xl bg-[#2D583F] hover:bg-[#234631] text-white"
                >
                  Next Step
                  <ArrowRight className="size-4" />
                </Button>
              )}
            </div>
          </div>

          {/* Right Column: Live WhatsApp Preview */}
          <aside className="space-y-4">
            <div className="rounded-2xl border border-stone-200/80 dark:border-stone-800 bg-white dark:bg-[#131915] p-4 sticky top-4 space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold flex items-center gap-1.5">
                  <MessageSquare className="size-4 text-[#5F7C65]" />
                  Live Preview
                </span>
                {sampleRow && (
                  <span className="text-[10px] text-stone-500 font-mono truncate max-w-[140px]">
                    {sampleRow.contactName || sampleRow.phoneNumber}
                  </span>
                )}
              </div>

              {selectedTemplate ? (
                <div className="bg-[#2D583F] text-white rounded-2xl rounded-tr-xs p-4 text-xs leading-relaxed space-y-2 shadow-md">
                  {templateMeta.requiresMedia && (
                    <div className="rounded-xl bg-black/20 p-3 text-center text-[11px] text-white/80">
                      {templateMeta.mediaFormat} Header {mediaUrl ? "Attached" : "(Pending)"}
                    </div>
                  )}
                  <div className="whitespace-pre-wrap break-words">{previewBody || templateMeta.bodyText}</div>
                  {templateMeta.footerText && (
                    <p className="text-[10px] text-white/70 pt-1 border-t border-white/10">{templateMeta.footerText}</p>
                  )}
                  {templateMeta.buttons.length > 0 && (
                    <div className="pt-2 border-t border-white/15 space-y-1.5">
                      {templateMeta.buttons.map((b, i) => (
                        <div key={i} className="rounded-lg bg-black/20 py-1.5 text-center font-medium text-[11px]">
                          {b.text}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-stone-300 dark:border-stone-800 py-10 text-center text-xs text-stone-500">
                  Select a template to preview it here.
                </div>
              )}

              {rules.length > 0 && (
                <div className="pt-2 border-t border-stone-100 dark:border-stone-800 space-y-1.5">
                  <p className="text-[11px] font-semibold text-stone-500 uppercase tracking-wider">Automated Flow</p>
                  {rules.map((r, i) => (
                    <div
                      key={i}
                      className="text-[11px] flex items-center justify-between gap-2 text-stone-600 dark:text-stone-300"
                    >
                      <span className="truncate">
                        {r.triggerType === "BUTTON_CLICK" ? `"${r.triggerValue}"` : r.triggerType}
                      </span>
                      <span className="font-mono text-[10px] text-[#2D583F] dark:text-[#8EAE95] shrink-0">
                        {r.actionType === "SEND_FLOW" ? "→ Flow" : r.actionType === "SEND_TEXT" ? "→ Reply" : "→ Track"}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </aside>
        </div>
      </div>

      <MediaPickerDialog
        isOpen={mediaPickerOpen}
        onClose={() => setMediaPickerOpen(false)}
        mediaTypeFilter={templateMeta.mediaFormat ? templateMeta.mediaFormat.toLowerCase() : undefined}
        onSelect={(media) => {
          if (media.url) setMediaUrl(media.url);
          setMediaPickerOpen(false);
        }}
      />
    </div>
  );
}
