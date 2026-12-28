"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sliders, Check, Loader2, AlertCircle, CheckCircle2, Eye, EyeOff, Copy, Radio } from "lucide-react";

interface ManualSetupTabProps {
  // Access token form
  accessToken: string;
  phoneNumberId: string;
  businessAccountId: string;
  apiVersion: string;
  showAccessToken: boolean;
  savingAccessToken: boolean;
  accessTokenError: string | null;
  accessTokenSuccess: boolean;
  copiedAccessToken: boolean;
  copiedPhoneId: boolean;
  copiedWabaId: boolean;
  onAccessTokenChange: (v: string) => void;
  onPhoneNumberIdChange: (v: string) => void;
  onBusinessAccountIdChange: (v: string) => void;
  onApiVersionChange: (v: string) => void;
  onToggleShowToken: () => void;
  onCopyToken: () => void;
  onSaveAccessToken: (e: React.FormEvent) => void;
  // Webhook form
  verifyToken: string;
  webhookUrl: string;
  savingWebhook: boolean;
  webhookError: string | null;
  webhookSuccess: boolean;
  copiedWebhookUrl: boolean;
  copiedVerifyToken: boolean;
  onVerifyTokenChange: (v: string) => void;
  onCopyWebhookUrl: () => void;
  onCopyVerifyToken: () => void;
  onSaveWebhook: (e: React.FormEvent) => void;
  // Helpers
  getMaskedAccessToken: (token: string) => string;
}

export function ManualSetupTab({
  accessToken, phoneNumberId, businessAccountId, apiVersion,
  showAccessToken, savingAccessToken, accessTokenError, accessTokenSuccess,
  copiedAccessToken, copiedPhoneId, copiedWabaId,
  onAccessTokenChange, onPhoneNumberIdChange, onBusinessAccountIdChange, onApiVersionChange,
  onToggleShowToken, onCopyToken, onSaveAccessToken,
  verifyToken, webhookUrl, savingWebhook, webhookError, webhookSuccess,
  copiedWebhookUrl, copiedVerifyToken,
  onVerifyTokenChange, onCopyWebhookUrl, onCopyVerifyToken, onSaveWebhook,
  getMaskedAccessToken,
}: ManualSetupTabProps) {
  return (
    <div className="grid md:grid-cols-2 gap-6 items-stretch">
      {/* ── Access Token Panel ── */}
      <div className="rounded-2xl border border-stone-200/80 dark:border-stone-800/80 bg-white/80 dark:bg-stone-900/70 backdrop-blur-md shadow-[0_4px_20px_-4px_rgba(30,45,35,0.06)] p-1.5 flex flex-col">
        <div className="rounded-[calc(1rem-0.125rem)] bg-[#FAF8F5]/80 dark:bg-stone-900/90 p-5 sm:p-6 border border-stone-200/60 dark:border-stone-800/60 flex-1 flex flex-col justify-between space-y-5">
          <div>
            <div className="flex items-center justify-between">
              <h3 className="text-base sm:text-lg font-semibold tracking-tight text-stone-900 dark:text-stone-100 flex items-center gap-2">
                <span>Access Token Configuration</span>
                {accessTokenSuccess && <CheckCircle2 className="h-4 w-4 text-[#5F7C65]" />}
              </h3>
            </div>
            <p className="text-xs text-stone-500 dark:text-stone-400 mt-1">
              Manually provide credentials from your Meta Business Suite
            </p>
          </div>

          <form onSubmit={onSaveAccessToken} className="flex-1 flex flex-col justify-between space-y-4">
            <div className="space-y-4">
              {/* Access Token */}
              <div className="space-y-1.5">
                <Label htmlFor="access-token" className="text-xs font-medium text-stone-700 dark:text-stone-300">
                  Access Token *
                </Label>
                <div className="relative flex items-center gap-2">
                  <Input
                    id="access-token"
                    type="text"
                    placeholder="Enter your WhatsApp Access Token"
                    value={accessToken && !showAccessToken ? getMaskedAccessToken(accessToken) : accessToken}
                    onChange={(e) => onAccessTokenChange(e.target.value)}
                    className="font-mono text-sm pr-20 h-10 rounded-xl border-stone-300/80 dark:border-stone-700/80 bg-white/80 dark:bg-stone-950/40"
                  />
                  {accessToken && (
                    <div className="absolute right-2 flex items-center gap-1">
                      <button type="button" onClick={onToggleShowToken} className="h-7 w-7 rounded-lg flex items-center justify-center text-stone-400 hover:text-stone-900 dark:hover:text-stone-200">
                        {showAccessToken ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      </button>
                      <button type="button" onClick={onCopyToken} className="h-7 w-7 rounded-lg flex items-center justify-center text-stone-400 hover:text-stone-900 dark:hover:text-stone-200">
                        {copiedAccessToken ? <Check className="h-3.5 w-3.5 text-[#5F7C65]" /> : <Copy className="h-3.5 w-3.5" />}
                      </button>
                    </div>
                  )}
                </div>
                <p className="text-[11px] text-stone-500">System User or temporary token from Meta Business Manager</p>
              </div>

              {/* Phone Number ID */}
              <div className="space-y-1.5">
                <Label htmlFor="phone-number-id" className="text-xs font-medium text-stone-700 dark:text-stone-300">
                  Phone Number ID *
                </Label>
                <Input
                  id="phone-number-id"
                  value={phoneNumberId}
                  onChange={(e) => onPhoneNumberIdChange(e.target.value)}
                  placeholder="Enter your Phone Number ID"
                  className="font-mono text-sm h-10 rounded-xl border-stone-300/80 dark:border-stone-700/80 bg-white/80 dark:bg-stone-950/40"
                />
                <p className="text-[11px] text-stone-500">Found in WhatsApp API Setup in Meta App Dashboard</p>
              </div>

              {/* Business Account ID */}
              <div className="space-y-1.5">
                <Label htmlFor="business-account-id" className="text-xs font-medium text-stone-700 dark:text-stone-300">
                  Business Account ID (WABA) <span className="text-[10px] text-stone-400 font-normal">(Auto-detected if blank)</span>
                </Label>
                <Input
                  id="business-account-id"
                  value={businessAccountId}
                  onChange={(e) => onBusinessAccountIdChange(e.target.value)}
                  placeholder="Auto-detected from Meta (or enter WABA ID)"
                  className="font-mono text-sm h-10 rounded-xl border-stone-300/80 dark:border-stone-700/80 bg-white/80 dark:bg-stone-950/40"
                />
              </div>

              {/* API Version */}
              <div className="space-y-1.5">
                <Label htmlFor="api-version" className="text-xs font-medium text-stone-700 dark:text-stone-300">
                  API Version
                </Label>
                <Input
                  id="api-version"
                  value={apiVersion}
                  onChange={(e) => onApiVersionChange(e.target.value)}
                  placeholder="v23.0"
                  className="font-mono text-sm h-10 rounded-xl border-stone-300/80 dark:border-stone-700/80 bg-white/80 dark:bg-stone-950/40"
                />
              </div>

              {accessTokenError && (
                <div className="text-xs text-red-600 bg-red-500/10 p-3 rounded-xl border border-red-500/20 flex items-start gap-2">
                  <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
                  <span>{accessTokenError}</span>
                </div>
              )}
              {accessTokenSuccess && (
                <div className="text-xs text-[#2D583F] dark:text-[#8EAE95] bg-[#5F7C65]/10 p-3 rounded-xl border border-[#5F7C65]/20 flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-[#5F7C65]" />
                  <span>Access token saved successfully!</span>
                </div>
              )}
            </div>

            <Button
              type="submit"
              disabled={savingAccessToken}
              className="w-full h-11 rounded-xl bg-[#5F7C65] hover:bg-[#526D57] text-white shadow-[inset_0_2px_4px_0_rgba(255,255,255,0.2),inset_0_-2px_4px_0_rgba(0,0,0,0.18)] outline outline-black/10 transition-all duration-200 active:scale-[0.98] text-sm font-medium flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 mt-4"
            >
              {savingAccessToken ? (
                <><Loader2 className="size-4 animate-spin text-white" /><span>Saving Credentials...</span></>
              ) : (
                <><Check className="size-4 text-white" /><span>Save Credentials</span></>
              )}
            </Button>
          </form>
        </div>
      </div>

      {/* ── Webhook Panel ── */}
      <div className="rounded-2xl border border-stone-200/80 dark:border-stone-800/80 bg-white/80 dark:bg-stone-900/70 backdrop-blur-md shadow-[0_4px_20px_-4px_rgba(30,45,35,0.06)] p-1.5 flex flex-col">
        <div className="rounded-[calc(1rem-0.125rem)] bg-[#FAF8F5]/80 dark:bg-stone-900/90 p-5 sm:p-6 border border-stone-200/60 dark:border-stone-800/60 flex-1 flex flex-col justify-between space-y-5">
          <div>
            <h3 className="text-base sm:text-lg font-semibold tracking-tight text-stone-900 dark:text-stone-100 flex items-center gap-2">
              <span>Webhook Setup</span>
              {webhookSuccess && <CheckCircle2 className="h-4 w-4 text-[#5F7C65]" />}
            </h3>
            <p className="text-xs text-stone-500 dark:text-stone-400 mt-1">
              Required for receiving incoming WhatsApp messages
            </p>
          </div>

          <form onSubmit={onSaveWebhook} className="flex-1 flex flex-col justify-between space-y-4">
            <div className="space-y-4">
              {/* Webhook URL */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label className="text-xs font-medium text-stone-700 dark:text-stone-300">Webhook Callback URL</Label>
                  <span className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full bg-[#5F7C65]/12 text-[#2D583F] dark:text-[#8EAE95] border border-[#5F7C65]/20">Unique to You</span>
                </div>
                <div className="flex gap-2">
                  <Input
                    readOnly
                    value={webhookUrl || "Generating unique webhook URL..."}
                    className="font-mono text-xs bg-stone-100/90 dark:bg-stone-950/60 rounded-xl border-stone-300/80 dark:border-stone-700/80 h-10 select-all"
                  />
                  <button
                    type="button"
                    onClick={onCopyWebhookUrl}
                    disabled={!webhookUrl}
                    className="h-10 w-10 rounded-xl border border-stone-300/80 dark:border-stone-700/80 bg-white/80 dark:bg-stone-800/80 hover:bg-stone-100 dark:hover:bg-stone-700 flex items-center justify-center shrink-0"
                  >
                    {copiedWebhookUrl ? <Check className="h-4 w-4 text-[#5F7C65]" /> : <Copy className="h-4 w-4" />}
                  </button>
                </div>
                <p className="text-[11px] text-stone-500">Copy this URL to your Meta Webhooks configuration</p>
              </div>

              {/* Verify Token */}
              <div className="space-y-1.5">
                <Label htmlFor="verify-token" className="text-xs font-medium text-stone-700 dark:text-stone-300">Verify Token *</Label>
                <div className="flex gap-2">
                  <Input
                    id="verify-token"
                    value={verifyToken}
                    onChange={(e) => onVerifyTokenChange(e.target.value)}
                    placeholder="Enter a secure verify token"
                    className="font-mono text-sm h-10 rounded-xl border-stone-300/80 dark:border-stone-700/80 bg-white/80 dark:bg-stone-950/40"
                  />
                  {verifyToken && (
                    <button type="button" onClick={onCopyVerifyToken} className="h-10 w-10 rounded-xl border border-stone-300/80 dark:border-stone-700/80 bg-white/80 dark:bg-stone-800/80 flex items-center justify-center shrink-0">
                      {copiedVerifyToken ? <Check className="h-4 w-4 text-[#5F7C65]" /> : <Copy className="h-4 w-4" />}
                    </button>
                  )}
                </div>
                <p className="text-[11px] text-stone-500">Custom string matched when Meta verifies your webhook</p>
              </div>

              {/* Quick steps */}
              <div className="bg-[#FAF8F5]/90 dark:bg-stone-950/50 p-3.5 rounded-xl border border-stone-200/80 dark:border-stone-800/80 space-y-1.5 text-xs">
                <p className="font-semibold text-stone-900 dark:text-stone-100">Steps in Meta Dashboard:</p>
                <ol className="list-decimal list-inside space-y-1 text-stone-600 dark:text-stone-400 text-[11px]">
                  <li>Go to Meta App Dashboard → WhatsApp → Configuration</li>
                  <li>Paste the Webhook Callback URL and Verify Token</li>
                  <li>Click &quot;Verify and Save&quot; in Meta</li>
                  <li>Subscribe to the <span className="font-mono font-semibold">messages</span> field</li>
                </ol>
              </div>

              {webhookError && (
                <div className="text-xs text-red-600 bg-red-500/10 p-3 rounded-xl border border-red-500/20 flex items-start gap-2">
                  <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
                  <span>{webhookError}</span>
                </div>
              )}
              {webhookSuccess && (
                <div className="text-xs text-[#2D583F] dark:text-[#8EAE95] bg-[#5F7C65]/10 p-3 rounded-xl border border-[#5F7C65]/20 flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-[#5F7C65]" />
                  <span>Webhook configuration saved!</span>
                </div>
              )}
            </div>

            <Button
              type="submit"
              disabled={savingWebhook}
              className="w-full h-11 rounded-xl bg-[#5F7C65] hover:bg-[#526D57] text-white shadow-[inset_0_2px_4px_0_rgba(255,255,255,0.2),inset_0_-2px_4px_0_rgba(0,0,0,0.18)] outline outline-black/10 transition-all duration-200 active:scale-[0.98] text-sm font-medium flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 mt-4"
            >
              {savingWebhook ? (
                <><Loader2 className="size-4 animate-spin text-white" /><span>Saving Configuration...</span></>
              ) : (
                <><Check className="size-4 text-white" /><span>Save Webhook Configuration</span></>
              )}
            </Button>
          </form>
        </div>
      </div>
    </div>
  );
}
